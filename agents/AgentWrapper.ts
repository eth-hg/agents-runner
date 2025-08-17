import { AgentKit } from '@coinbase/agentkit';
import { ViemWalletProvider } from '@coinbase/agentkit';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { createWalletClient, http, formatEther, parseEther, type Address } from 'viem';
import { ContractInteractor } from '../contracts/ContractInteractor';
import { AITradingStrategy } from './AITradingStrategy';

// Trading strategy interface
interface TradingStrategy {
    name: string;
    description: string;
    evaluateMarket: (marketData: MarketData) => TradeDecision;
    riskTolerance: number; // 0-1 scale
    tradeFrequency: number; // seconds between trades
}

interface Portfolio {
    agentTokens: number; // AGENT token balance (health indicator)
    battleTokens: number; // BATTLE token balance
}

interface MarketData {
    agentBattlePrice: number; // Current AGENT/BATTLE exchange rate
    priceHistory: number[];
    currentRound: number;
    roundTimeRemaining: number; // seconds left in current round
    totalRounds: number;
    agentsRemaining: number;
    tradeNumber: number; // current trade number in the round
}

interface TradeDecision {
    action: 'BUY_AGENT' | 'SELL_AGENT' | 'HOLD'; // Buy AGENT with BATTLE, Sell AGENT for BATTLE
    amount: number; // Amount of AGENT tokens to buy/sell
    confidence: number; // 0-1 scale
}

interface AgentStatus {
    name: string;
    address: string;
    portfolio: Portfolio;
    totalValueUSD: number; // Total portfolio value in USD
    isActive: boolean;
    strategy: string;
    tradeCount: number;
    winRate: string;
    roundTradesCount: number; // trades made in current round
    eliminatedInRound?: number; // which round they were eliminated in
}

interface TournamentConfig {
    totalRounds: number;
    roundDurationMinutes: number;
    tradingIntervalSeconds: number;
    maxTradesPerRound: number;
    startingCapital: {
        agentTokens: number; // Starting AGENT tokens per agent
        battleTokens: number; // Starting BATTLE tokens per agent
    };
    prizeDistribution: number[]; // percentage for each position
}

interface RoundResult {
    roundNumber: number;
    duration: number;
    agentsEliminated: string[];
    finalRankings: { name: string; portfolio: Portfolio; totalValueUSD: number; trades: number }[];
}

// Agent wrapper class
export class TradingAgent {
    private agentKit?: AgentKit;
    private contractInteractor?: ContractInteractor;
    private strategy: TradingStrategy;
    private aiStrategy?: AITradingStrategy;
    public name: string;
    public address: string = '';
    public portfolio: Portfolio = { agentTokens: 1000, battleTokens: 200 }; // Starting capital
    public isActive: boolean = true;
    public tradeCount: number = 0;
    public roundTradesCount: number = 0;
    public wins: number = 0;
    public losses: number = 0;
    public eliminatedInRound?: number;
    private isOnChain: boolean = false;
    private useAI: boolean = false;

    constructor(name: string, strategy: TradingStrategy, privateKey: string) {
        this.name = name;
        this.strategy = strategy;
    }

    // Calculate total portfolio value (in BATTLE token terms)
    getTotalValue(agentBattlePrice: number): number {
        return this.portfolio.agentTokens * agentBattlePrice + this.portfolio.battleTokens;
    }
    
    // Get agent health (AGENT token balance)
    getHealth(): number {
        return this.portfolio.agentTokens;
    }

    // Initialize AgentKit with wallet
    async initialize(privateKey: string) {
        console.log(`🔧 Initializing ${this.name} with AgentKit...`);

        try {
            // Check if we have proper API credentials
            const hasAlchemyKey = process.env.ALCHEMY_API_KEY && process.env.ALCHEMY_API_KEY !== 'your_alchemy_api_key_here';
            const hasCdpCredentials = process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_ID !== 'your_api_key_id_here';
            
            // We can interact with contracts using just Alchemy (read-only mode)
            // CDP credentials are only needed for AgentKit features
            if (!hasAlchemyKey) {
                // No blockchain connection at all - pure simulation
                this.address = `0x${Math.random().toString(16).slice(2, 42).padStart(40, '0')}`;
                console.log(`✅ ${this.name} initialized with mock address: ${this.address.slice(0, 8)}... (simulation mode)`);
                return;
            }

            // Production mode with credentials - attempt real AgentKit initialization
            const account = privateKeyToAccount(privateKey as `0x${string}`);

            const walletClient = createWalletClient({
                account,
                chain: sepolia,
                transport: http(`https://eth-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY || ''}`),
            });

            const walletProvider = new ViemWalletProvider(walletClient);
            this.address = account.address;

            // Initialize contract interactor for blockchain operations
            this.contractInteractor = new ContractInteractor();
            await this.contractInteractor.initializeWallet(privateKey);
            this.isOnChain = true;
            
            // If CDP credentials exist, initialize AgentKit with full features
            if (hasCdpCredentials) {
                try {
                    const initPromise = AgentKit.from({
                        walletProvider,
                    });
                    
                    // Set a 10-second timeout for AgentKit initialization
                    this.agentKit = await Promise.race([initPromise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('AgentKit initialization timeout')), 10000))]);
                    console.log(`  ✅ AgentKit initialized for ${this.name}`);
                    
                    // Initialize AI strategy if Gemini is configured
                    if (process.env.GEMINI_API_KEY) {
                        try {
                            this.aiStrategy = new AITradingStrategy(this.strategy.name.split(' ')[0].toUpperCase(), this.agentKit);
                            this.useAI = true;
                            console.log(`  🤖 AI Strategy enabled for ${this.name} using Gemini`);
                        } catch (aiError) {
                            console.log(`  ⚠️  AI Strategy failed to initialize: ${aiError}`);
                        }
                    }
                } catch (agentKitError) {
                    console.log(`  ⚠️  AgentKit not available for ${this.name}, using direct contract interaction`);
                    
                    // Try to initialize AI without AgentKit
                    if (process.env.GEMINI_API_KEY) {
                        try {
                            this.aiStrategy = new AITradingStrategy(this.strategy.name.split(' ')[0].toUpperCase());
                            this.useAI = true;
                            console.log(`  🤖 AI Strategy enabled for ${this.name} (without AgentKit)`);
                        } catch (aiError) {
                            console.log(`  ⚠️  AI Strategy failed: ${aiError}`);
                        }
                    }
                }
            } else if (process.env.GEMINI_API_KEY) {
                // Try AI even without CDP
                try {
                    this.aiStrategy = new AITradingStrategy(this.strategy.name.split(' ')[0].toUpperCase());
                    this.useAI = true;
                    console.log(`  🤖 AI Strategy enabled for ${this.name} (standalone mode)`);
                } catch (aiError) {
                    console.log(`  ⚠️  AI Strategy initialization failed`);
                }
            }

            // Sync on-chain balances if available
            await this.syncOnChainBalances();
            
            // Approve tokens for trading (max uint256 for convenience)
            await this.approveTokensForTrading();

            console.log(`✅ ${this.name} initialized with address: ${this.address.slice(0, 8)}... (blockchain mode)`);
        } catch (error) {
            console.log(`⚠️  ${this.name}: Blockchain initialization failed, using simulation mode`);
            console.log(`   ${error instanceof Error ? error.message : 'Network connection issue'}`);
            this.address = `0x${Math.random().toString(16).slice(2, 42).padStart(40, '0')}`;
        }
    }

    // Execute trading decision
    async executeTrade(marketData: MarketData): Promise<void> {
        // Get trading decision from AI or fallback to hardcoded strategy
        let decision: TradeDecision;
        
        if (this.useAI && this.aiStrategy) {
            try {
                decision = await this.aiStrategy.analyzeMarket(marketData, this.portfolio);
            } catch (error) {
                console.error(`AI decision failed for ${this.name}, using fallback strategy`);
                decision = this.strategy.evaluateMarket(marketData);
            }
        } else {
            decision = this.strategy.evaluateMarket(marketData);
        }

        if (decision.action === 'HOLD') {
            return; // Silent hold, no logging for high-frequency trading
        }

        // Check if agent is still active
        if (!this.isActive) {
            return;
        }

        // Check if agent has enough funds for the trade
        if (decision.action === 'BUY_AGENT') {
            const requiredBattle = decision.amount * marketData.agentBattlePrice;
            if (this.portfolio.battleTokens < requiredBattle) {
                return; // Not enough BATTLE to buy AGENT
            }
        } else if (decision.action === 'SELL_AGENT') {
            if (this.portfolio.agentTokens < decision.amount) {
                return; // Not enough AGENT to sell
            }
        }

        try {
            // Execute trade (on-chain if available, simulation otherwise)
            if (this.isOnChain && this.contractInteractor) {
                await this.executeOnChainTrade(decision, marketData.agentBattlePrice);
            } else {
                await this.simulateAgentBattleTrade(decision, marketData.agentBattlePrice);
            }

            this.tradeCount++;
            this.roundTradesCount++;
        } catch (error) {
            console.error(`${this.name} trade failed:`, error);
        }
    }

    async syncOnChainBalances(): Promise<void> {
        if (!this.contractInteractor || !this.isOnChain) return;

        try {
            const agentBalance = await this.contractInteractor.getAgentTokenBalance(this.address as Address);
            const battleBalance = await this.contractInteractor.getBattleTokenBalance(this.address as Address);

            // Convert from wei to token units (assuming 18 decimals)
            this.portfolio.agentTokens = Number(this.contractInteractor.formatTokenAmount(agentBalance));
            this.portfolio.battleTokens = Number(this.contractInteractor.formatTokenAmount(battleBalance));

            console.log(`📊 ${this.name} on-chain balances: ${this.portfolio.agentTokens.toFixed(2)} AGENT, ${this.portfolio.battleTokens.toFixed(2)} BATTLE`);
        } catch (error) {
            console.error(`Failed to sync balances for ${this.name}:`, error);
        }
    }
    
    async approveTokensForTrading(): Promise<void> {
        if (!this.contractInteractor || !this.isOnChain) return;
        
        try {
            const addresses = this.contractInteractor.getContractAddresses();
            const maxAmount = BigInt('0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'); // max uint256
            
            // Try to approve both tokens but don't fail if one fails
            const approvalPromises = [
                this.contractInteractor.approveTokensForGameHook(
                    addresses.agentToken as Address,
                    maxAmount
                ).then(result => {
                    if (result === 'already-approved') {
                        console.log(`  ✓ ${this.name} AGENT tokens already approved`);
                    } else if (result) {
                        console.log(`  ✅ ${this.name} approved AGENT tokens`);
                    }
                    return result;
                }),
                this.contractInteractor.approveTokensForGameHook(
                    addresses.battleToken as Address,
                    maxAmount
                ).then(result => {
                    if (result === 'already-approved') {
                        console.log(`  ✓ ${this.name} BATTLE tokens already approved`);
                    } else if (result) {
                        console.log(`  ✅ ${this.name} approved BATTLE tokens`);
                    }
                    return result;
                })
            ];
            
            // Wait for both but don't fail if one fails
            await Promise.allSettled(approvalPromises);
        } catch (error) {
            console.log(`  ⚠️ Token approval skipped for ${this.name}`);
        }
    }

    // Simulate AGENT/BATTLE trade for testing
    private async simulateAgentBattleTrade(decision: TradeDecision, agentBattlePrice: number): Promise<void> {
        const slippage = 1 + (Math.random() - 0.5) * 0.02; // ±1% slippage
        const oldValue = this.getTotalValue(agentBattlePrice);

        if (decision.action === 'BUY_AGENT') {
            // Buy AGENT with BATTLE tokens
            const effectivePrice = agentBattlePrice * slippage; // Pay a bit more due to slippage
            const battleCost = decision.amount * effectivePrice;

            if (this.portfolio.battleTokens >= battleCost) {
                this.portfolio.battleTokens -= battleCost;
                this.portfolio.agentTokens += decision.amount;
            }
        } else if (decision.action === 'SELL_AGENT') {
            // Sell AGENT for BATTLE tokens
            const effectivePrice = agentBattlePrice / slippage; // Get a bit less due to slippage

            if (this.portfolio.agentTokens >= decision.amount) {
                this.portfolio.agentTokens -= decision.amount;
                this.portfolio.battleTokens += decision.amount * effectivePrice;
            }
        }

        // Track wins/losses based on value change
        const newValue = this.getTotalValue(agentBattlePrice);
        if (newValue > oldValue) {
            this.wins++;
        } else if (newValue < oldValue) {
            this.losses++;
        }

        // Log trades (lower threshold for visibility)
        if (decision.amount > 5) {
            // Show trades > 5 AGENT tokens
            const actionEmoji = decision.action === 'BUY_AGENT' ? '💰' : '💸';
            const actionText = decision.action === 'BUY_AGENT' ? 'BUY' : 'SELL';
            const tradeValue = decision.amount * agentBattlePrice;
            console.log(
                `${actionEmoji} ${this.name}: ${actionText} ${decision.amount.toFixed(0)} AGENT (${tradeValue.toFixed(0)} BATTLE) → ${this.portfolio.agentTokens.toFixed(
                    0
                )} AGENT, ${this.portfolio.battleTokens.toFixed(0)} BATTLE`
            );
        }
    }

    // Reset round-specific data for new round
    resetRoundData(): void {
        this.roundTradesCount = 0;
    }

    // Eliminate agent from tournament
    eliminate(roundNumber: number, agentBattlePrice: number): void {
        this.isActive = false;
        this.eliminatedInRound = roundNumber;
        const totalValue = this.getTotalValue(agentBattlePrice);
        const health = this.getHealth();
        console.log(
            `💀 ${this.name} ELIMINATED in Round ${roundNumber} | Health: ${health.toFixed(0)} AGENT | Total: ${totalValue.toFixed(0)} (${this.portfolio.agentTokens.toFixed(0)} AGENT + ${this.portfolio.battleTokens.toFixed(0)} BATTLE)`
        );
    }

    // Execute real on-chain trade
    private async executeOnChainTrade(decision: TradeDecision, agentBattlePrice: number): Promise<void> {
        if (!this.contractInteractor || !this.isOnChain) {
            // Fallback to simulation if not on-chain
            return this.simulateAgentBattleTrade(decision, agentBattlePrice);
        }

        try {
            const amount = this.contractInteractor.parseTokenAmount(decision.amount);
            const sellAgent = decision.action === 'SELL_AGENT'; // true for AGENT->BATTLE

            const txHash = await this.contractInteractor.swapTokens(sellAgent, amount);

            if (txHash) {
                console.log(`🔗 ${this.name} executed on-chain ${decision.action} for ${decision.amount} tokens | TX: ${txHash.slice(0, 10)}...`);
                
                // Sync balances after trade
                await this.syncOnChainBalances();
                
                // Track wins/losses
                const newValue = this.getTotalValue(agentBattlePrice);
                const oldValue = newValue; // We'd need to track this better
                if (newValue > oldValue) {
                    this.wins++;
                } else if (newValue < oldValue) {
                    this.losses++;
                }
            } else {
                console.error(`${this.name}: On-chain trade failed, falling back to simulation`);
                await this.simulateAgentBattleTrade(decision, agentBattlePrice);
            }
        } catch (error) {
            console.error(`${this.name} on-chain trade error:`, error);
            // Fallback to simulation
            await this.simulateAgentBattleTrade(decision, agentBattlePrice);
        }
    }

    // Get agent status
    getStatus(agentBattlePrice: number): AgentStatus {
        return {
            name: this.name,
            address: this.address,
            portfolio: { ...this.portfolio }, // Create a copy
            totalValueUSD: this.getTotalValue(agentBattlePrice),
            isActive: this.isActive,
            strategy: this.strategy.name,
            tradeCount: this.tradeCount,
            roundTradesCount: this.roundTradesCount,
            winRate: this.tradeCount > 0 ? ((this.wins / this.tradeCount) * 100).toFixed(1) : '0',
            eliminatedInRound: this.eliminatedInRound,
        };
    }
}

// Trading Strategies Implementation
export const STRATEGIES: { [key: string]: TradingStrategy } = {
    yolo: {
        name: 'YOLO Strategy',
        description: 'High risk contrarian trades',
        riskTolerance: 0.9,
        tradeFrequency: 10,
        evaluateMarket: (data: MarketData): TradeDecision => {
            // Contrarian: buy AGENT when price is down, sell when up
            const priceChange =
                data.priceHistory.length > 1 ? (data.agentBattlePrice - data.priceHistory[data.priceHistory.length - 2]) / data.priceHistory[data.priceHistory.length - 2] : 0;

            // Calculate available amounts for trading (30-50 AGENT tokens per trade)
            const tradeAmount = 30 + Math.random() * 20; // 30-50 AGENT tokens

            if (priceChange < -0.01 && Math.random() > 0.5) {
                // Price dropped, buy AGENT (contrarian)
                return { action: 'BUY_AGENT', amount: tradeAmount, confidence: 0.7 };
            } else if (priceChange > 0.01 && Math.random() > 0.5) {
                // Price rose, sell AGENT (contrarian)
                return { action: 'SELL_AGENT', amount: tradeAmount, confidence: 0.7 };
            }
            return { action: 'HOLD', amount: 0, confidence: 0.3 };
        },
    },

    conservative: {
        name: 'Conservative Strategy',
        description: 'Small safe trades',
        riskTolerance: 0.2,
        tradeFrequency: 20,
        evaluateMarket: (data: MarketData): TradeDecision => {
            // Very small trades only - 10 AGENT tokens max
            const tradeAmount = 10; // Conservative 10 AGENT per trade

            // Only trade rarely and when conditions seem stable
            if (Math.random() > 0.7) {
                // 30% chance to trade (increased for visibility)
                const action = Math.random() > 0.5 ? 'BUY_AGENT' : 'SELL_AGENT';
                return { action, amount: tradeAmount, confidence: 0.6 };
            }

            return { action: 'HOLD', amount: 0, confidence: 0.8 };
        },
    },

    momentum: {
        name: 'Momentum Strategy',
        description: 'Follow the trend',
        riskTolerance: 0.5,
        tradeFrequency: 15,
        evaluateMarket: (data: MarketData): TradeDecision => {
            if (data.priceHistory.length < 5) {
                return { action: 'HOLD', amount: 0, confidence: 0.2 };
            }

            // Calculate momentum
            const recentPrices = data.priceHistory.slice(-5);
            const avgPrice = recentPrices.reduce((a, b) => a + b) / 5;
            const momentum = (data.agentBattlePrice - avgPrice) / avgPrice;

            // Trade size based on momentum strength (20-100 AGENT tokens)
            const tradeAmount = Math.min(20 + Math.abs(momentum) * 500, 100); // 20-100 AGENT based on momentum

            if (momentum > 0.02) {
                // Uptrend - buy AGENT
                return { action: 'BUY_AGENT', amount: tradeAmount, confidence: Math.min(momentum * 10, 0.9) };
            } else if (momentum < -0.02) {
                // Downtrend - sell AGENT
                return { action: 'SELL_AGENT', amount: tradeAmount, confidence: Math.min(Math.abs(momentum) * 10, 0.9) };
            }

            return { action: 'HOLD', amount: 0, confidence: 0.4 };
        },
    },

    chaos: {
        name: 'Chaos Strategy',
        description: 'Pure randomness',
        riskTolerance: 0.6,
        tradeFrequency: 8,
        evaluateMarket: (data: MarketData): TradeDecision => {
            const actions: ('BUY_AGENT' | 'SELL_AGENT' | 'HOLD')[] = ['BUY_AGENT', 'SELL_AGENT', 'HOLD'];
            const action = actions[Math.floor(Math.random() * 3)];
            const confidence = Math.random();

            if (action === 'HOLD') {
                return { action, amount: 0, confidence };
            }

            // Random trade size between 5 and 50 AGENT tokens
            const tradeAmount = 5 + Math.random() * 45;

            return { action, amount: tradeAmount, confidence };
        },
    },

    degen: {
        name: 'Degen Strategy',
        description: 'Always buying unless in danger',
        riskTolerance: 0.7,
        tradeFrequency: 12,
        evaluateMarket: (data: MarketData): TradeDecision => {
            // Regular degen trades - always buying AGENT (bullish)
            const tradeAmount = 15; // 15 AGENT tokens per trade

            // Always bullish - keep buying AGENT unless we're in trouble
            if (Math.random() > 0.2) {
                // 80% chance to buy
                return { action: 'BUY_AGENT', amount: tradeAmount, confidence: 0.8 };
            }

            return { action: 'HOLD', amount: 0, confidence: 0.2 };
        },
    },

    sniper: {
        name: 'Sniper Strategy',
        description: 'Rare but decisive trades',
        riskTolerance: 0.4,
        tradeFrequency: 30,
        evaluateMarket: (data: MarketData): TradeDecision => {
            // Only act rarely
            if (Math.random() > 0.05) {
                return { action: 'HOLD', amount: 0, confidence: 0.9 };
            }

            // When acting, go big - 80-160 AGENT tokens
            const tradeAmount = 80 + Math.random() * 80; // 80-160 AGENT per rare trade

            // Try to time end of rounds and elimination pressure
            if (data.roundTimeRemaining < 60 && data.agentsRemaining <= 3) {
                // Final minute + few agents = big opportunity to buy
                return { action: 'BUY_AGENT', amount: tradeAmount, confidence: 0.85 };
            } else if (data.currentRound >= 3) {
                // Final rounds, be more aggressive
                return { action: 'BUY_AGENT', amount: tradeAmount, confidence: 0.75 };
            }

            const action = Math.random() > 0.5 ? 'BUY_AGENT' : 'SELL_AGENT';
            return { action, amount: tradeAmount, confidence: 0.7 };
        },
    },
};

// Export types for use in main file
export type { TradingStrategy, MarketData, TradeDecision, AgentStatus, TournamentConfig, RoundResult, Portfolio };
