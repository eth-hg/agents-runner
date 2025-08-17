import { createPublicClient, createWalletClient, http, type PublicClient, type WalletClient, type Address, parseEther, formatEther, encodeFunctionData, encodeAbiParameters } from 'viem';
import { sepolia } from 'viem/chains';

// Universal Router commands from the Commands library
const COMMANDS = {
    V4_SWAP: 0x10, // Command for V4 swaps
    FLAG_ALLOW_REVERT: 0x80 // Flag to allow revert
} as const;

// Universal Router ABI - based on the actual contract
const UNIVERSAL_ROUTER_ABI = [
    {
        inputs: [
            { name: 'commands', type: 'bytes' },
            { name: 'inputs', type: 'bytes[]' },
            { name: 'deadline', type: 'uint256' }
        ],
        name: 'execute',
        outputs: [],
        stateMutability: 'payable',
        type: 'function'
    }
] as const;

// V4 Swap input structure
const V4_SWAP_EXACT_IN_SINGLE = [
    { name: 'poolKey', type: 'tuple', components: [
        { name: 'currency0', type: 'address' },
        { name: 'currency1', type: 'address' },
        { name: 'fee', type: 'uint24' },
        { name: 'tickSpacing', type: 'int24' },
        { name: 'hooks', type: 'address' }
    ]},
    { name: 'zeroForOne', type: 'bool' },
    { name: 'amountIn', type: 'uint256' },
    { name: 'amountOutMinimum', type: 'uint256' },
    { name: 'hookData', type: 'bytes' },
    { name: 'recipient', type: 'address' }
] as const;

export class UniversalRouterSwap {
    private universalRouterAddress: Address;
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
        this.universalRouterAddress = '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b' as Address;
        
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
            
            // First approve the token to the Universal Router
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
                args: [params.agentAddress, this.universalRouterAddress]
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
                    args: [this.universalRouterAddress, params.amountIn * 10n], // Approve 10x for future trades
                    account: params.agentAddress as any
                });
                
                await publicClient.waitForTransactionReceipt({ hash: approveHash });
                console.log(`  ✓ Approved ${params.sellAgent ? 'AGENT' : 'BATTLE'} tokens to Universal Router`);
            }

            // Encode hook data with agent address
            const hookData = encodeAbiParameters(
                [{ type: 'address' }],
                [params.agentAddress]
            );

            // Encode the V4 swap parameters
            const swapParams = encodeAbiParameters(
                V4_SWAP_EXACT_IN_SINGLE,
                [
                    poolKey,
                    zeroForOne,
                    params.amountIn,
                    0n, // amountOutMinimum - accept any amount (add slippage protection in production)
                    hookData,
                    params.agentAddress // recipient
                ]
            );

            // Build the command and inputs arrays
            const commands = '0x' + COMMANDS.V4_SWAP.toString(16).padStart(2, '0'); // Single V4_SWAP command
            const inputs = [swapParams];
            const deadline = BigInt(Math.floor(Date.now() / 1000) + 300); // 5 minutes from now

            // Execute the swap through Universal Router
            const swapHash = await walletClient.writeContract({
                address: this.universalRouterAddress,
                abi: UNIVERSAL_ROUTER_ABI,
                functionName: 'execute',
                args: [commands, inputs, deadline],
                account: params.agentAddress as any
            });

            const receipt = await publicClient.waitForTransactionReceipt({ hash: swapHash });
            
            console.log(`  ✅ Swap executed via Universal Router: ${swapHash.slice(0, 10)}...`);
            return receipt.transactionHash;
        } catch (error: any) {
            // Log more detail about the error
            if (error.message?.includes('429') || error.message?.includes('rate')) {
                console.error('  ⚠️ Rate limited by RPC');
            } else if (error.message?.includes('revert')) {
                console.error('  ⚠️ Swap reverted:', error.shortMessage || error.message);
            } else {
                console.error('  ⚠️ Swap error:', error.message?.substring(0, 80));
            }
            return null;
        }
    }
}

export default UniversalRouterSwap;