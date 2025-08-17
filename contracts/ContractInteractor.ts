import { createPublicClient, createWalletClient, http, parseAbi, type PublicClient, type WalletClient, type Address, formatEther, parseEther } from 'viem';
import { sepolia } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import AgentTokenABI from '../abis/tokens/AgentToken.json';
import BattleTokenABI from '../abis/tokens/BattleToken.json';
import GameManagerABI from '../abis/GameManager.json';
import GameHookV4ABI from '../abis/GameHookV4.json';
import { UniversalRouterSwap } from './UniversalRouterSwap';

interface ContractAddresses {
    agentToken: Address;
    battleToken: Address;
    gameManager: Address;
    gameHook: Address;
    poolManager: Address;
    poolId: string;
}

export class ContractInteractor {
    private publicClient: PublicClient;
    private walletClient?: WalletClient;
    private addresses: ContractAddresses;
    private account?: ReturnType<typeof privateKeyToAccount>;
    private swapRouter?: UniversalRouterSwap;

    constructor() {
        this.addresses = {
            agentToken: (process.env.AGENT_TOKEN || '0xcd4a0b3b4ed6f1e01e8db4355476dc8cc199710e') as Address,
            battleToken: (process.env.BATTLE_TOKEN || '0xc551e59a9e94f698e03ca4ccb84d475c6d31df6b') as Address,
            gameManager: (process.env.GAME_MANAGER_ADDRESS || process.env.GAME_MANAGER || '0x1C69d8eF5c7234c4EA180D443AFAA6E025727997') as Address,
            gameHook: (process.env.GAME_HOOK || '0x2C9b0f8676F90b02Ff0a738428F6197e47Fe40C0') as Address,
            poolManager: (process.env.Pool_Manager || '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543') as Address,
            poolId: process.env.Pool_ID || '0x46f32ee3f0d12f4e53a472b51cc804ff07e0819a7474e31be9e0b279117b8d48',
        };

        this.publicClient = createPublicClient({
            chain: sepolia,
            transport: http(`https://eth-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY || ''}`),
        });
        
        // Initialize swap router with Universal Router
        this.swapRouter = new UniversalRouterSwap({
            agentToken: this.addresses.agentToken,
            battleToken: this.addresses.battleToken,
            gameHook: this.addresses.gameHook
        });
    }

    async initializeWallet(privateKey: string): Promise<void> {
        try {
            this.account = privateKeyToAccount(privateKey as `0x${string}`);
            this.walletClient = createWalletClient({
                account: this.account,
                chain: sepolia,
                transport: http(`https://eth-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY || ''}`),
            });
        } catch (error) {
            console.error('Failed to initialize wallet:', error);
            throw error;
        }
    }

    async getAgentTokenBalance(address: Address): Promise<bigint> {
        try {
            const balance = await this.publicClient.readContract({
                address: this.addresses.agentToken,
                abi: AgentTokenABI as any,
                functionName: 'balanceOf',
                args: [address],
            });
            return balance as bigint;
        } catch (error) {
            console.error('Failed to get AGENT token balance:', error);
            return 0n;
        }
    }

    async getBattleTokenBalance(address: Address): Promise<bigint> {
        try {
            const balance = await this.publicClient.readContract({
                address: this.addresses.battleToken,
                abi: BattleTokenABI as any,
                functionName: 'balanceOf',
                args: [address],
            });
            return balance as bigint;
        } catch (error) {
            console.error('Failed to get BATTLE token balance:', error);
            return 0n;
        }
    }

    async transferAgentTokens(to: Address, amount: bigint): Promise<string | null> {
        if (!this.walletClient || !this.account) {
            console.error('Wallet not initialized');
            return null;
        }

        try {
            const hash = await this.walletClient.writeContract({
                address: this.addresses.agentToken,
                abi: AgentTokenABI as any,
                functionName: 'transfer',
                args: [to, amount],
                account: this.account,
            });

            const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
            return receipt.transactionHash;
        } catch (error) {
            console.error('Failed to transfer AGENT tokens:', error);
            return null;
        }
    }

    async transferBattleTokens(to: Address, amount: bigint): Promise<string | null> {
        if (!this.walletClient || !this.account) {
            console.error('Wallet not initialized');
            return null;
        }

        try {
            const hash = await this.walletClient.writeContract({
                address: this.addresses.battleToken,
                abi: BattleTokenABI as any,
                functionName: 'transfer',
                args: [to, amount],
                account: this.account,
            });

            const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
            return receipt.transactionHash;
        } catch (error) {
            console.error('Failed to transfer BATTLE tokens:', error);
            return null;
        }
    }

    async swapTokens(
        sellAgent: boolean, // true = AGENT to BATTLE, false = BATTLE to AGENT
        amountIn: bigint
    ): Promise<string | null> {
        if (!this.walletClient || !this.account || !this.swapRouter) {
            console.error('Wallet or router not initialized');
            return null;
        }

        try {
            const result = await this.swapRouter.executeSwap(
                this.walletClient,
                this.publicClient,
                {
                    amountIn,
                    sellAgent,
                    agentAddress: this.account.address
                }
            );
            
            return result;
        } catch (error) {
            console.error('Failed to swap tokens:', error);
            return null;
        }
    }

    async getGameState(): Promise<any> {
        try {
            const gameState = await this.publicClient.readContract({
                address: this.addresses.gameManager,
                abi: GameManagerABI as any,
                functionName: 'getGameState',
                args: [],
            });
            return gameState;
        } catch (error) {
            console.error('Failed to get game state:', error);
            return null;
        }
    }

    async isGameActive(): Promise<boolean> {
        try {
            const isActive = await this.publicClient.readContract({
                address: this.addresses.gameManager,
                abi: GameManagerABI as any,
                functionName: 'gameActive',
                args: [],
            });
            return isActive as boolean;
        } catch (error) {
            console.error('Failed to check if game is active:', error);
            return false;
        }
    }

    async getCurrentRound(): Promise<number> {
        try {
            const round = await this.publicClient.readContract({
                address: this.addresses.gameManager,
                abi: GameManagerABI as any,
                functionName: 'currentRound',
                args: [],
            });
            return Number(round);
        } catch (error) {
            console.error('Failed to get current round:', error);
            return 0;
        }
    }

    async startGame(): Promise<string | null> {
        if (!this.walletClient || !this.account) {
            console.error('Wallet not initialized');
            return null;
        }

        try {
            const hash = await this.walletClient.writeContract({
                address: this.addresses.gameManager,
                abi: GameManagerABI as any,
                functionName: 'startGame',
                args: [],
                account: this.account,
            });

            const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
            return receipt.transactionHash;
        } catch (error) {
            console.error('Failed to start game:', error);
            return null;
        }
    }

    async approveTokensForGameHook(tokenAddress: Address, amount: bigint): Promise<string | null> {
        if (!this.walletClient || !this.account) {
            console.error('Wallet not initialized');
            return null;
        }

        try {
            const abi = tokenAddress === this.addresses.agentToken ? AgentTokenABI : BattleTokenABI;
            
            // Check current allowance first
            const currentAllowance = await this.publicClient.readContract({
                address: tokenAddress,
                abi: abi as any,
                functionName: 'allowance',
                args: [this.account.address, this.addresses.gameHook],
            }) as bigint;
            
            // If already approved enough, skip
            if (currentAllowance >= amount / 2n) {
                console.log(`  ✓ Already approved`);
                return 'already-approved';
            }
            
            const hash = await this.walletClient.writeContract({
                address: tokenAddress,
                abi: abi,
                functionName: 'approve',
                args: [this.addresses.gameHook, amount],
                account: this.account,
            });

            const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
            return receipt.transactionHash;
        } catch (error) {
            // Don't log full error, just the message
            const errorMsg = error instanceof Error ? error.message : 'Unknown error';
            if (errorMsg.includes('429')) {
                console.log('  ⚠️ Rate limited, skipping approval');
            } else {
                console.log(`  ⚠️ Approval failed: ${errorMsg.substring(0, 50)}...`);
            }
            return null;
        }
    }

    async registerAgent(agentAddress: Address): Promise<string | null> {
        if (!this.walletClient || !this.account) {
            console.error('Wallet not initialized');
            return null;
        }

        try {
            const hash = await this.walletClient.writeContract({
                address: this.addresses.gameManager,
                abi: GameManagerABI as any,
                functionName: 'registerAgent',
                args: [agentAddress],
                account: this.account,
            });

            const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
            return receipt.transactionHash;
        } catch (error) {
            console.error('Failed to register agent:', error);
            return null;
        }
    }

    formatTokenAmount(amount: bigint, decimals: number = 18): string {
        return formatEther(amount);
    }

    parseTokenAmount(amount: string | number, decimals: number = 18): bigint {
        return parseEther(amount.toString());
    }

    getContractAddresses(): ContractAddresses {
        return this.addresses;
    }
}

export default ContractInteractor;