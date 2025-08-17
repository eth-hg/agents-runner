import { createPublicClient, createWalletClient, http, type PublicClient, type WalletClient, type Address, parseEther, formatEther, encodeFunctionData, encodePacked } from 'viem';
import { sepolia } from 'viem/chains';

// Swap router ABI - based on IUniswapV4Router04
const SWAP_ROUTER_ABI = [
    {
        inputs: [
            {
                components: [
                    { name: 'amountIn', type: 'uint256' },
                    { name: 'amountOutMin', type: 'uint256' },
                    { name: 'zeroForOne', type: 'bool' },
                    {
                        components: [
                            { name: 'currency0', type: 'address' },
                            { name: 'currency1', type: 'address' },
                            { name: 'fee', type: 'uint24' },
                            { name: 'tickSpacing', type: 'int24' },
                            { name: 'hooks', type: 'address' }
                        ],
                        name: 'poolKey',
                        type: 'tuple'
                    },
                    { name: 'hookData', type: 'bytes' },
                    { name: 'receiver', type: 'address' },
                    { name: 'deadline', type: 'uint256' }
                ],
                name: 'params',
                type: 'tuple'
            }
        ],
        name: 'swapExactTokensForTokens',
        outputs: [{ name: 'amountOut', type: 'uint256' }],
        stateMutability: 'nonpayable',
        type: 'function'
    }
] as const;

export class SwapRouter {
    private swapRouterAddress: Address;
    private agentToken: Address;
    private battleToken: Address;
    private gameHook: Address;
    
    // Constants from AGENT-TRADING.TXT
    private LP_FEE = 3000; // 0.3%
    private TICK_SPACING = 60;

    constructor(addresses: {
        agentToken: Address;
        battleToken: Address;
        gameHook: Address;
    }) {
        // Universal Router address for Sepolia
        this.swapRouterAddress = '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b' as Address;
        
        this.agentToken = addresses.agentToken;
        this.battleToken = addresses.battleToken;
        this.gameHook = addresses.gameHook;
    }

    buildPoolKey() {
        // Determine currency order (lower address first)
        const [currency0, currency1] = this.agentToken.toLowerCase() < this.battleToken.toLowerCase()
            ? [this.agentToken, this.battleToken]
            : [this.battleToken, this.agentToken];

        return {
            currency0,
            currency1,
            fee: this.LP_FEE,
            tickSpacing: this.TICK_SPACING,
            hooks: this.gameHook
        };
    }

    async executeSwap(
        walletClient: WalletClient,
        publicClient: PublicClient,
        params: {
            amountIn: bigint;
            sellAgent: boolean; // true: AGENT->BATTLE, false: BATTLE->AGENT
            agentAddress: Address;
        }
    ): Promise<string | null> {
        try {
            const poolKey = this.buildPoolKey();
            
            // Determine swap direction
            const agentIsToken0 = poolKey.currency0.toLowerCase() === this.agentToken.toLowerCase();
            const zeroForOne = params.sellAgent ? agentIsToken0 : !agentIsToken0;
            
            // Encode agent address in hook data
            const hookData = encodePacked(['address'], [params.agentAddress]);
            
            // Build swap params
            const swapParams = {
                amountIn: params.amountIn,
                amountOutMin: 0n, // Accept any amount (slippage protection should be added)
                zeroForOne,
                poolKey,
                hookData,
                receiver: params.agentAddress,
                deadline: BigInt(Math.floor(Date.now() / 1000) + 60) // 60 seconds from now
            };

            // First approve the token to the router
            const tokenToApprove = params.sellAgent ? this.agentToken : this.battleToken;
            
            // Check current allowance
            const allowance = await publicClient.readContract({
                address: tokenToApprove,
                abi: [
                    {
                        inputs: [
                            { name: 'owner', type: 'address' },
                            { name: 'spender', type: 'address' }
                        ],
                        name: 'allowance',
                        outputs: [{ name: '', type: 'uint256' }],
                        type: 'function',
                        stateMutability: 'view'
                    }
                ],
                functionName: 'allowance',
                args: [params.agentAddress, this.swapRouterAddress]
            }) as bigint;

            // Approve if needed
            if (allowance < params.amountIn) {
                const approveHash = await walletClient.writeContract({
                    address: tokenToApprove,
                    abi: [
                        {
                            inputs: [
                                { name: 'spender', type: 'address' },
                                { name: 'amount', type: 'uint256' }
                            ],
                            name: 'approve',
                            outputs: [{ name: '', type: 'bool' }],
                            type: 'function',
                            stateMutability: 'nonpayable'
                        }
                    ],
                    functionName: 'approve',
                    args: [this.swapRouterAddress, params.amountIn * 2n], // Approve 2x for future trades
                    account: params.agentAddress as any
                });
                
                await publicClient.waitForTransactionReceipt({ hash: approveHash });
                console.log(`  ✓ Approved ${params.sellAgent ? 'AGENT' : 'BATTLE'} tokens to router`);
            }

            // Execute the swap
            const swapHash = await walletClient.writeContract({
                address: this.swapRouterAddress,
                abi: SWAP_ROUTER_ABI,
                functionName: 'swapExactTokensForTokens',
                args: [swapParams],
                account: params.agentAddress as any
            });

            const receipt = await publicClient.waitForTransactionReceipt({ hash: swapHash });
            
            console.log(`  ✅ Swap executed: ${swapHash.slice(0, 10)}...`);
            return receipt.transactionHash;
        } catch (error) {
            console.error('Swap failed:', error);
            return null;
        }
    }
}

export default SwapRouter;