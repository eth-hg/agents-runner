import { AgentKit } from '@coinbase/agentkit';
import 'dotenv/config';

interface Agent {
    name: string;
    strategy: 'yolo' | 'conservative' | 'momentum' | 'random' | 'degen' | 'sniper';
    personality: string;
    portfolio: number; // Total ETH value
    lastTrades: number[]; // Track trade history for strategies
    tradeCount: number;
    wins: number;
    losses: number;
    isActive: boolean;
    agentkit?: AgentKit; // Optional for now, will be required in phase 2
}

const AGENTS_CONFIG: Omit<Agent, 'portfolio' | 'lastTrades' | 'tradeCount' | 'wins' | 'losses' | 'isActive' | 'agentkit'>[] = [
    {
        name: 'YOLO Yuri',
        strategy: 'yolo',
        personality: 'High risk, high reward - trades 30-50% of portfolio, contrarian player',
    },
    {
        name: 'Safe Sam',
        strategy: 'conservative',
        personality: 'Conservative survivor - never trades more than 5%, aims to survive not win',
    },
    {
        name: 'Momentum Mike',
        strategy: 'momentum',
        personality: 'Follows trends - tracks last 5 moves, medium risk 10-20% trades',
    },
    {
        name: 'Chaos Charlie',
        strategy: 'random',
        personality: 'Pure randomness - random amounts 1-25%, the wildcard',
    },
    {
        name: 'Degen Dan',
        strategy: 'degen',
        personality: 'Always buying - constantly buying small amounts, never sells unless desperate',
    },
    {
        name: 'Sniper Sarah',
        strategy: 'sniper',
        personality: 'Waits for opportunities - mostly holds, makes big 40% trades rarely',
    },
];

// Mock price for simulation (will be real price feeds in Phase 2)
let mockPrice = 100;
let priceHistory: number[] = [100];
let gameRound = 0;

async function createAgent(config: (typeof AGENTS_CONFIG)[0]): Promise<Agent> {
    let agentkit: AgentKit | undefined;

    // Initialize AgentKit if credentials are available
    try {
        if (process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET) {
            console.log(`🔧 ${config.name}: AgentKit credentials found - Phase 2 will initialize real wallets`);
            console.log(`⚠️  For now running in hunger games simulation mode`);
            // Phase 2: Real AgentKit initialization will go here
            // const walletProvider = await CdpWallet.create({ ... });
            // agentkit = await AgentKit.from({ walletProvider, actionProviders: [walletActionProvider()] });
        } else {
            console.log(`⚠️  ${config.name}: Running in hunger games simulation mode (no CDP credentials)`);
        }
    } catch (error) {
        console.log(`⚠️  ${config.name}: AgentKit initialization failed, using simulation mode`);
    }

    return {
        ...config,
        portfolio: Number(process.env.STARTING_ETH_BALANCE) || 1.0, // Start with 1.0 ETH
        lastTrades: [],
        tradeCount: 0,
        wins: 0,
        losses: 0,
        isActive: true,
        agentkit,
    };
}

function executeStrategy(agent: Agent): { action: 'BUY' | 'SELL' | 'HOLD'; amount: number } {
    // Check if eliminated first
    if (agent.portfolio < 0.5) {
        agent.isActive = false;
        console.log(`💀 ${agent.name} ELIMINATED with ${agent.portfolio.toFixed(3)} ETH`);
        return { action: 'HOLD', amount: 0 };
    }

    switch (agent.strategy) {
        case 'yolo':
            // YOLO Yuri: Big contrarian trades (30-50% of portfolio)
            const marketSentiment = priceHistory.length > 1 ? priceHistory[priceHistory.length - 1] > priceHistory[priceHistory.length - 2] : false;
            const yoloAmount = agent.portfolio * (0.3 + Math.random() * 0.2); // 30-50%

            if (marketSentiment && Math.random() > 0.6) {
                // Market going up, YOLO sells (contrarian)
                return { action: 'SELL', amount: Math.min(yoloAmount, agent.portfolio * 0.8) };
            } else if (!marketSentiment && Math.random() > 0.6) {
                // Market going down, YOLO buys
                return { action: 'BUY', amount: yoloAmount };
            }
            return { action: 'HOLD', amount: 0 };

        case 'conservative':
            // Safe Sam: Small trades only when "safe" (max 5%)
            const safeAmount = agent.portfolio * 0.05; // Max 5%

            // Only trade if portfolio is healthy
            if (agent.portfolio > 0.75) {
                if (Math.random() > 0.8) {
                    // 20% chance to trade
                    return { action: Math.random() > 0.5 ? 'BUY' : 'SELL', amount: safeAmount };
                }
            }
            return { action: 'HOLD', amount: 0 };

        case 'momentum':
            // Momentum Mike: Track trend from last 5 prices (10-20% trades)
            if (priceHistory.length < 5) return { action: 'HOLD', amount: 0 };

            const recentPrices = priceHistory.slice(-5);
            const avgRecent = recentPrices.reduce((a, b) => a + b) / 5;
            const currentPrice = priceHistory[priceHistory.length - 1];
            const momentumAmount = agent.portfolio * (0.1 + Math.random() * 0.1); // 10-20%

            if (currentPrice > avgRecent * 1.02) {
                // Uptrend - buy
                return { action: 'BUY', amount: momentumAmount };
            } else if (currentPrice < avgRecent * 0.98) {
                // Downtrend - sell
                return { action: 'SELL', amount: Math.min(momentumAmount, agent.portfolio * 0.8) };
            }
            return { action: 'HOLD', amount: 0 };

        case 'random':
            // Chaos Charlie: Pure chaos (1-25% random amounts)
            const chaosAction = ['BUY', 'SELL', 'HOLD'][Math.floor(Math.random() * 3)] as 'BUY' | 'SELL' | 'HOLD';
            const chaosAmount = agent.portfolio * (0.01 + Math.random() * 0.24); // 1-25%

            if (chaosAction === 'SELL') {
                return { action: chaosAction, amount: Math.min(chaosAmount, agent.portfolio * 0.8) };
            }
            return { action: chaosAction, amount: chaosAction === 'HOLD' ? 0 : chaosAmount };

        case 'degen':
            // Degen Dan: Always buying unless in danger (8% chunks)
            const degenAmount = agent.portfolio * 0.08; // 8% chunks

            if (agent.portfolio < 0.6) {
                // Panic sell to survive
                return { action: 'SELL', amount: Math.min(degenAmount * 2, agent.portfolio * 0.5) };
            }
            // Otherwise always buy (unless unlucky)
            return Math.random() > 0.3 ? { action: 'BUY', amount: degenAmount } : { action: 'HOLD', amount: 0 };

        case 'sniper':
            // Sniper Sarah: Rare but big trades (40% when she acts)
            if (Math.random() > 0.95) {
                // 5% chance to act
                const sniperAmount = agent.portfolio * 0.4; // Big 40% trades
                // Try to time it when others might be eliminated
                const recentPrice = priceHistory.length > 1 ? priceHistory[priceHistory.length - 1] : mockPrice;
                const avgPrice = priceHistory.length > 0 ? priceHistory.reduce((a, b) => a + b) / priceHistory.length : mockPrice;

                if (recentPrice < avgPrice * 0.85) {
                    // Price is low, time to buy
                    return { action: 'BUY', amount: sniperAmount };
                } else if (recentPrice > avgPrice * 1.15) {
                    // Price is high, time to sell
                    return { action: 'SELL', amount: Math.min(sniperAmount, agent.portfolio * 0.8) };
                }
            }
            return { action: 'HOLD', amount: 0 };

        default:
            return { action: 'HOLD', amount: 0 };
    }
}

// Simulate price impact of trades
function updateMockPrice(action: string, amount: number) {
    const impact = amount * 0.5; // Price impact based on trade size
    if (action === 'BUY') {
        mockPrice += impact;
    } else if (action === 'SELL') {
        mockPrice -= impact;
    }
    // Add some random walk
    mockPrice += (Math.random() - 0.5) * 2;
    mockPrice = Math.max(mockPrice, 50); // Floor price at $50
    priceHistory.push(mockPrice);
    if (priceHistory.length > 20) priceHistory.shift(); // Keep last 20
}

// Simulate portfolio change from trade
function simulateTradeResult(agent: Agent, action: string, amount: number) {
    if (action === 'BUY') {
        // Simulate buying - spend ETH, might gain or lose value
        const slippage = 1 + (Math.random() - 0.5) * 0.1; // ±5% slippage
        agent.portfolio -= amount * slippage;
        // Simulate getting tokens that might gain/lose value
        const tokenValue = amount * (mockPrice / 100) * (1 + (Math.random() - 0.5) * 0.2); // ±10% P&L
        agent.portfolio += tokenValue;
    } else if (action === 'SELL') {
        // Simulate selling - gain ETH with slippage
        const slippage = 1 + (Math.random() - 0.5) * 0.1; // ±5% slippage
        const saleValue = amount * (mockPrice / 100) * slippage;
        agent.portfolio += saleValue;
    }

    agent.portfolio = Math.max(0, agent.portfolio); // Can't go negative
    agent.tradeCount++;

    // Track trade result
    const profitLoss = (mockPrice - 100) / 100; // Simplified P&L calculation
    if (profitLoss > 0) {
        agent.wins++;
    } else {
        agent.losses++;
    }
}

async function runHungerGames() {
    console.log('🎮 Starting AI Trading Hunger Games!');
    console.log('=====================================');
    console.log('⚡ Elimination Rule: Portfolio < 0.5 ETH = ELIMINATED');
    console.log('🏆 Last Agent Standing WINS!\n');

    // Initialize agents
    const agents = await Promise.all(AGENTS_CONFIG.map(createAgent));

    console.log('🤖 Agents entering the arena:');
    agents.forEach((agent) => {
        console.log(`- ${agent.name}: ${agent.personality}`);
    });

    let gameInterval: NodeJS.Timeout;

    const gameLoop = () => {
        gameRound++;
        console.log(`\n========== ROUND ${gameRound} ==========`);
        console.log(`💰 Current Price: $${mockPrice.toFixed(2)}`);

        let activeAgents = agents.filter((a) => a.isActive);
        console.log(`🔥 Active Agents: ${activeAgents.length}`);

        if (activeAgents.length <= 1) {
            // Game over - we have a winner!
            console.log('\n🎊 HUNGER GAMES COMPLETED! 🎊');
            console.log('==============================');

            const winner = activeAgents[0];
            if (winner) {
                console.log(`🏆 WINNER: ${winner.name}!`);
                console.log(`💰 Final Portfolio: ${winner.portfolio.toFixed(3)} ETH`);
                console.log(`📈 Total Trades: ${winner.tradeCount}`);
                console.log(`🎯 Win Rate: ${winner.tradeCount > 0 ? ((winner.wins / winner.tradeCount) * 100).toFixed(1) : 0}%`);
            } else {
                console.log('💀 No survivors - Everyone eliminated!');
            }

            console.log('\n📊 ELIMINATION ORDER:');
            const eliminatedOrder = agents.filter((a) => !a.isActive).reverse();
            eliminatedOrder.forEach((agent, index) => {
                console.log(`${eliminatedOrder.length - index}. ${agent.name} - Final Portfolio: ${agent.portfolio.toFixed(3)} ETH`);
            });

            clearInterval(gameInterval);
            return;
        }

        // Execute strategies for active agents
        console.log('\n⚔️  Agent Actions:');
        activeAgents.forEach((agent) => {
            const decision = executeStrategy(agent);

            if (!agent.isActive) return; // Skip if just eliminated

            if (decision.action !== 'HOLD') {
                console.log(
                    `${decision.action === 'BUY' ? '💰' : '💸'} ${agent.name}: ${decision.action} ${decision.amount.toFixed(3)} ETH | Portfolio: ${agent.portfolio.toFixed(3)} ETH`
                );

                // Execute the trade
                simulateTradeResult(agent, decision.action, decision.amount);
                updateMockPrice(decision.action, decision.amount);

                // Log updated portfolio
                console.log(`   New Portfolio: ${agent.portfolio.toFixed(3)} ETH`);
            } else {
                console.log(`⏸️  ${agent.name}: HOLDING | Portfolio: ${agent.portfolio.toFixed(3)} ETH`);
            }
        });

        // Performance report every 3 rounds
        if (gameRound % 3 === 0) {
            console.log('\n📊 HUNGER GAMES LEADERBOARD:');
            console.log('============================');
            const sortedAgents = [...agents].sort((a, b) => b.portfolio - a.portfolio);
            sortedAgents.forEach((agent, index) => {
                const status = agent.isActive ? '✅' : '💀';
                const pnl = ((agent.portfolio - 1) * 100).toFixed(1);
                console.log(`${index + 1}. ${status} ${agent.name}: ${agent.portfolio.toFixed(3)} ETH (${Number(pnl) >= 0 ? '+' : ''}${pnl}%) | ${agent.tradeCount} trades`);
            });
        }
    };

    // Start the hunger games!
    gameInterval = setInterval(gameLoop, 5000); // Every 5 seconds

    // Handle manual shutdown
    process.on('SIGINT', () => {
        console.log('\n\n⏹️  Game manually stopped...');
        clearInterval(gameInterval);

        console.log('\n📊 FINAL STANDINGS:');
        console.log('===================');
        const sortedAgents = [...agents].sort((a, b) => b.portfolio - a.portfolio);
        sortedAgents.forEach((agent, index) => {
            const status = agent.isActive ? '✅ SURVIVOR' : '💀 ELIMINATED';
            console.log(`${index + 1}. ${status} - ${agent.name}: ${agent.portfolio.toFixed(3)} ETH`);
        });

        process.exit(0);
    });
}

async function main() {
    try {
        console.log('🎮 AIPump Agent Runner - Hackathon Edition');
        console.log('==========================================');
        console.log('Press Ctrl+C to stop\n');

        await runHungerGames();
    } catch (error) {
        console.error('❌ Error:', error);
        process.exit(1);
    }
}

main().catch(console.error);
