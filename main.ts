import { TradingAgent, STRATEGIES } from './agents/AgentWrapper';
import type { MarketData, AgentStatus, TournamentConfig, RoundResult, Portfolio } from './agents/AgentWrapper';
import { generatePrivateKey } from 'viem/accounts';
import { ContractInteractor } from './contracts/ContractInteractor';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

// Set CDP credentials for AgentKit
if (process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET) {
    process.env.CDP_API_KEY_NAME = process.env.CDP_API_KEY_ID;
    process.env.CDP_API_KEY_PRIVATE_KEY = process.env.CDP_API_KEY_SECRET;
}

// Tournament Configuration
const IS_TEST_MODE = process.env.NODE_ENV === 'test' || process.argv.includes('--test');

const TOURNAMENT_CONFIG: TournamentConfig = {
    totalRounds: 4,
    roundDurationMinutes: IS_TEST_MODE ? 1 : 10, // 1 minute for testing, 10 for real tournament
    tradingIntervalSeconds: 5,
    maxTradesPerRound: IS_TEST_MODE ? 12 : 120, // 12 for test (1min), 120 for real (10min)
    startingCapital: {
        agentTokens: 1000, // 1000 AGENT tokens per agent (health indicator)
        battleTokens: 200, // 200 BATTLE tokens per agent
    },
    prizeDistribution: [0.4, 0.25, 0.15, 0.1, 0.075, 0.025], // 1st gets 40%, 2nd gets 25%, etc.
};

// Reduce agents for testing to avoid rate limits
const USE_ALL_AGENTS = process.env.USE_ALL_AGENTS === 'true';
const AGENTS_CONFIG = USE_ALL_AGENTS
    ? [
          { name: 'YOLO Yuri', strategy: 'yolo', privateKeyEnv: 'AGENT_PRIVATE_KEY_1' },
          { name: 'Safe Sam', strategy: 'conservative', privateKeyEnv: 'AGENT_PRIVATE_KEY_2' },
          { name: 'Momentum Mike', strategy: 'momentum', privateKeyEnv: 'AGENT_PRIVATE_KEY_3' },
          { name: 'Chaos Charlie', strategy: 'chaos', privateKeyEnv: 'AGENT_PRIVATE_KEY_4' },
          { name: 'Degen Dan', strategy: 'degen', privateKeyEnv: 'AGENT_PRIVATE_KEY_5' },
          { name: 'Sniper Sarah', strategy: 'sniper', privateKeyEnv: 'AGENT_PRIVATE_KEY_6' },
      ]
    : [
          // Limited set for testing (3 agents to avoid rate limits)
          { name: 'YOLO Yuri', strategy: 'yolo', privateKeyEnv: 'AGENT_PRIVATE_KEY_1' },
          { name: 'Safe Sam', strategy: 'conservative', privateKeyEnv: 'AGENT_PRIVATE_KEY_2' },
          { name: 'Degen Dan', strategy: 'degen', privateKeyEnv: 'AGENT_PRIVATE_KEY_5' },
      ];

// Tournament state
let currentRound = 0;
let roundResults: RoundResult[] = [];
const STARTING_AGENT_PRICE = 0.2; // 0.2 BATTLE per AGENT token (1 AGENT = 0.2 BATTLE)
let contractInteractor: ContractInteractor | null = null;

let marketData: MarketData = {
    agentBattlePrice: STARTING_AGENT_PRICE,
    priceHistory: [STARTING_AGENT_PRICE],
    currentRound: 1,
    roundTimeRemaining: TOURNAMENT_CONFIG.roundDurationMinutes * 60,
    totalRounds: TOURNAMENT_CONFIG.totalRounds,
    agentsRemaining: AGENTS_CONFIG.length,
    tradeNumber: 0,
};

async function initializeAgents(): Promise<TradingAgent[]> {
    console.log('🔧 Initializing AgentKit-powered trading agents...\n');
    const agents: TradingAgent[] = [];
    const isProduction = process.env.NODE_ENV === 'production';
    const hasAlchemyKey = process.env.ALCHEMY_API_KEY && process.env.ALCHEMY_API_KEY !== 'your_alchemy_api_key_here';

    // Initialize contract interactor if we have Alchemy key (can read contracts without CDP)
    if (hasAlchemyKey) {
        contractInteractor = new ContractInteractor();
        console.log('📡 Contract interactor initialized for blockchain operations');
        console.log(`   Network: Ethereum Sepolia`);
        console.log(`   RPC: Alchemy (${process.env.ALCHEMY_API_KEY?.slice(0, 6)}...)`);
    }

    for (let i = 0; i < AGENTS_CONFIG.length; i++) {
        const config = AGENTS_CONFIG[i];

        // Use private key from env if available (for production)
        // Otherwise generate a random key (for testing)
        let privateKey: string;
        const envKey = process.env[config.privateKeyEnv];

        if (envKey && envKey.length > 0) {
            privateKey = envKey;
            console.log(`\n[${i + 1}/${AGENTS_CONFIG.length}] Using configured wallet for ${config.name}`);
        } else {
            privateKey = generatePrivateKey();
            if (isProduction) {
                console.log(`  ⚠️  No private key configured for ${config.name}, using generated key`);
            }
        }

        const agent = new TradingAgent(config.name, STRATEGIES[config.strategy], privateKey);

        // Add delay between initializations to avoid rate limits
        if (i > 0 && hasAlchemyKey) {
            console.log('  ⏳ Waiting 2s to avoid rate limits...');
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }

        await agent.initialize(privateKey);
        agents.push(agent);
    }

    // If using real wallets, register agents and sync balances
    if (hasAlchemyKey && contractInteractor) {
        console.log('\n📄 Registering agents with GameManager...');
        for (const agent of agents) {
            if (agent.address && agent.address.startsWith('0x')) {
                try {
                    const txHash = await contractInteractor.registerAgent(agent.address as any);
                    if (txHash) {
                        console.log(`  ✅ ${agent.name} registered: ${txHash.slice(0, 10)}...`);
                    }
                } catch (error) {
                    console.log(`  ⚠️  Could not register ${agent.name}:`, error);
                }
            }
        }

        console.log('\n📊 Syncing on-chain balances...');
        for (const agent of agents) {
            await agent.syncOnChainBalances();
        }
    }

    return agents;
}

async function runRound(roundNumber: number, agents: TradingAgent[]): Promise<RoundResult> {
    console.log(`\n🏁 ===== ROUND ${roundNumber} STARTING =====`);
    console.log(`⏱️  Duration: ${TOURNAMENT_CONFIG.roundDurationMinutes} minutes`);
    console.log(`⚡ Trading every ${TOURNAMENT_CONFIG.tradingIntervalSeconds} seconds`);
    console.log(`🔥 Active Agents: ${agents.filter((a) => a.isActive).length}\n`);

    // Reset round data for all agents
    agents.forEach((agent) => agent.resetRoundData());

    const roundStartTime = Date.now();
    const roundDurationMs = TOURNAMENT_CONFIG.roundDurationMinutes * 60 * 1000;
    let tradeNumber = 0;

    return new Promise((resolve) => {
        // Trading function
        const executeTradingCycle = async () => {
            const elapsed = Date.now() - roundStartTime;
            const remainingMs = roundDurationMs - elapsed;

            // Check if round is finished first
            if (elapsed >= roundDurationMs) {
                clearInterval(tradingInterval);

                const activeAgents = agents.filter((a) => a.isActive);
                const rankings = activeAgents
                    .sort((a, b) => b.getTotalValue(marketData.agentBattlePrice) - a.getTotalValue(marketData.agentBattlePrice))
                    .map((agent) => ({
                        name: agent.name,
                        portfolio: { ...agent.portfolio },
                        totalValueUSD: agent.getTotalValue(marketData.agentBattlePrice),
                        trades: agent.roundTradesCount,
                    }));

                console.log(`\n🏁 ROUND ${roundNumber} COMPLETED!`);
                showRoundResults(roundNumber, agents, rankings);

                resolve({
                    roundNumber,
                    duration: TOURNAMENT_CONFIG.roundDurationMinutes,
                    agentsEliminated: [], // Will be filled by elimination function
                    finalRankings: rankings,
                });
                return;
            }

            // Update market data
            marketData.currentRound = roundNumber;
            marketData.roundTimeRemaining = Math.max(0, Math.floor(remainingMs / 1000));
            marketData.agentsRemaining = agents.filter((a) => a.isActive).length;
            marketData.tradeNumber = tradeNumber++;

            // Execute trades for all active agents
            for (const agent of agents.filter((a) => a.isActive)) {
                await agent.executeTrade(marketData);
            }

            // Update market price with more realistic dynamics
            updateMarketPrice(agents);

            // Show progress every 10 seconds in test mode, every minute in regular mode
            const progressInterval = IS_TEST_MODE ? 10000 : 60000;
            if (Math.floor(elapsed / progressInterval) !== Math.floor((elapsed - TOURNAMENT_CONFIG.tradingIntervalSeconds * 1000) / progressInterval)) {
                const minutesLeft = Math.ceil(remainingMs / 60000);
                const secondsLeft = Math.ceil(remainingMs / 1000);
                const timeDisplay = IS_TEST_MODE ? `${secondsLeft}s` : `${minutesLeft} min`;
                console.log(`⏰ Round ${roundNumber}: ${timeDisplay} remaining | AGENT/BATTLE: ${marketData.agentBattlePrice.toFixed(3)}`);
            }
        };

        // Execute first trading cycle immediately
        executeTradingCycle();

        // Then set up the interval for subsequent cycles
        const tradingInterval = setInterval(executeTradingCycle, TOURNAMENT_CONFIG.tradingIntervalSeconds * 1000);
    });
}

function updateMarketPrice(agents: TradingAgent[]): void {
    const activeAgents = agents.filter((a) => a.isActive);
    if (activeAgents.length === 0) return;

    // Calculate market influence based on agent health (AGENT token balance)
    const startingValue = TOURNAMENT_CONFIG.startingCapital.agentTokens * STARTING_AGENT_PRICE + TOURNAMENT_CONFIG.startingCapital.battleTokens;
    const totalValue = activeAgents.reduce((sum, a) => sum + a.getTotalValue(marketData.agentBattlePrice), 0);
    const avgValue = totalValue / activeAgents.length;
    const avgHealth = activeAgents.reduce((sum, a) => sum + a.getHealth(), 0) / activeAgents.length;
    const healthRatio = avgHealth / TOURNAMENT_CONFIG.startingCapital.agentTokens; // Health relative to starting 1000 AGENT

    // Price influenced by average agent health
    const healthFactor = (healthRatio - 1) * 0.01; // Price change based on health
    const volatility = 0.005 + Math.abs(healthFactor) * 0.01; // 0.5-1.5% volatility
    const randomWalk = (Math.random() - 0.5) * volatility;

    marketData.agentBattlePrice += healthFactor + randomWalk;
    marketData.agentBattlePrice = Math.max(marketData.agentBattlePrice, 0.1); // Floor price 0.1 BATTLE per AGENT
    marketData.agentBattlePrice = Math.min(marketData.agentBattlePrice, 0.5); // Ceiling price 0.5 BATTLE per AGENT

    marketData.priceHistory.push(marketData.agentBattlePrice);
    if (marketData.priceHistory.length > 50) marketData.priceHistory.shift();
}

function showRoundResults(roundNumber: number, agents: TradingAgent[], rankings: any[]): void {
    console.log('\n📊 ROUND RESULTS:');
    console.log('==================');
    const startingValue = TOURNAMENT_CONFIG.startingCapital.agentTokens * STARTING_AGENT_PRICE + TOURNAMENT_CONFIG.startingCapital.battleTokens;

    rankings.forEach((rank, idx) => {
        const agent = agents.find((a) => a.name === rank.name);
        const health = agent ? agent.getHealth() : 0;
        const pnl = (((rank.totalValueUSD - startingValue) / startingValue) * 100).toFixed(1);
        const status = agent?.isActive ? '✅' : '💀';
        const healthBar = '❤️'.repeat(Math.max(0, Math.floor(health / 200))); // Visual health indicator
        console.log(
            `${idx + 1}. ${status} ${rank.name}: ${rank.totalValueUSD.toFixed(0)} total (${Number(pnl) >= 0 ? '+' : ''}${pnl}%) | Health: ${health.toFixed(
                0
            )} AGENT ${healthBar} | ${rank.portfolio.battleTokens.toFixed(0)} BATTLE | ${rank.trades} trades`
        );
    });
}

function eliminateAgents(roundNumber: number, agents: TradingAgent[]): string[] {
    const activeAgents = agents.filter((a) => a.isActive);

    // Elimination rules per round
    let eliminationCount = 0;
    switch (roundNumber) {
        case 1:
            eliminationCount = 1;
            break; // 6 → 5
        case 2:
            eliminationCount = 2;
            break; // 5 → 3
        case 3:
            eliminationCount = 1;
            break; // 3 → 2
        case 4:
            eliminationCount = 0;
            break; // Final round, no eliminations
    }

    if (eliminationCount === 0) return [];

    // Sort by health (AGENT tokens) - eliminate agents with lowest health
    const sortedAgents = activeAgents.sort((a, b) => a.getHealth() - b.getHealth());
    const toEliminate = sortedAgents.slice(0, eliminationCount);

    console.log(`\n💀 ROUND ${roundNumber} ELIMINATIONS:`);
    toEliminate.forEach((agent) => {
        agent.eliminate(roundNumber, marketData.agentBattlePrice);
    });

    return toEliminate.map((a) => a.name);
}

function distributePrizes(agents: TradingAgent[]): void {
    const finalRankings = [...agents].sort((a, b) => b.getHealth() - a.getHealth()); // Rank by health (AGENT tokens)

    // Calculate total prize pool based on starting capital
    const totalStartingTokens = AGENTS_CONFIG.length * TOURNAMENT_CONFIG.startingCapital.agentTokens;

    console.log('\n💰 PRIZE DISTRIBUTION:');
    console.log('======================');
    console.log(`Total Starting AGENT Tokens: ${totalStartingTokens}\n`);

    finalRankings.forEach((agent, idx) => {
        const prizePercentage = TOURNAMENT_CONFIG.prizeDistribution[idx] || 0;
        const prizeAmount = totalStartingTokens * prizePercentage;
        const status = agent.eliminatedInRound ? `(Eliminated Round ${agent.eliminatedInRound})` : 'WINNER';
        const health = agent.getHealth();
        const totalValue = agent.getTotalValue(marketData.agentBattlePrice);

        console.log(`${idx + 1}. ${agent.name}: ${prizeAmount.toFixed(0)} AGENT prize (${(prizePercentage * 100).toFixed(1)}%) ${status}`);
        console.log(`   Final Health: ${health.toFixed(0)} AGENT | Total Value: ${totalValue.toFixed(0)} | ${agent.tradeCount} trades`);
    });
}

async function waitForGameStart(): Promise<boolean> {
    if (!contractInteractor) return true; // Skip in simulation mode

    console.log('\n🎮 Checking GameManager status...');

    const maxAttempts = 60; // Wait up to 5 minutes
    for (let i = 0; i < maxAttempts; i++) {
        const isActive = await contractInteractor.isGameActive();

        if (isActive) {
            const currentRound = await contractInteractor.getCurrentRound();
            console.log(`✅ Game is ACTIVE! Current round: ${currentRound}`);
            return true;
        }

        if (i === 0) {
            console.log('⏳ Game not started yet. Waiting for GameManager.startGame() to be called...');
            console.log('   (The contract owner needs to call startGame() on the GameManager)');
        }

        // Show progress every 30 seconds
        if (i > 0 && i % 6 === 0) {
            console.log(`   Still waiting... (${i * 5}s elapsed)`);
        }

        await new Promise((resolve) => setTimeout(resolve, 5000)); // Check every 5 seconds
    }

    console.log('❌ Game did not start after 5 minutes. Running in simulation mode.');
    return false;
}

async function runTournament() {
    console.log('🏆 AI TRADING TOURNAMENT - AgentKit Edition');
    console.log('============================================');
    if (IS_TEST_MODE) {
        console.log('🧪 TEST MODE - Accelerated tournament for development');
    }

    const isOnChain = contractInteractor !== null;
    if (isOnChain) {
        console.log('🔗 ON-CHAIN MODE - Trading on Ethereum Sepolia');
        const addresses = contractInteractor!.getContractAddresses();
        console.log(`  AGENT Token: ${addresses.agentToken.slice(0, 10)}...`);
        console.log(`  BATTLE Token: ${addresses.battleToken.slice(0, 10)}...`);
        console.log(`  Game Manager: ${addresses.gameManager.slice(0, 10)}...`);
    } else {
        console.log('🎮 SIMULATION MODE - No blockchain connection');
    }

    console.log(`🎯 ${TOURNAMENT_CONFIG.totalRounds} rounds × ${TOURNAMENT_CONFIG.roundDurationMinutes} minutes each`);
    console.log(`⚡ High-frequency trading every ${TOURNAMENT_CONFIG.tradingIntervalSeconds} seconds`);
    console.log(`📊 Up to ${TOURNAMENT_CONFIG.maxTradesPerRound} trades per agent per round`);
    console.log(`💰 Starting capital: ${TOURNAMENT_CONFIG.startingCapital.agentTokens} AGENT + ${TOURNAMENT_CONFIG.startingCapital.battleTokens} BATTLE per agent`);
    console.log(`🔄 Trading AGENT/BATTLE pair at ${STARTING_AGENT_PRICE} BATTLE per AGENT\n`);

    const agents = await initializeAgents();

    // Check if game is started on-chain
    if (isOnChain) {
        const gameStarted = await waitForGameStart();
        if (!gameStarted) {
            console.log('\n⚠️  Continuing in simulation mode without blockchain interaction...');
            contractInteractor = null; // Disable on-chain features
        }
    }

    // Display agent strategies
    console.log('🎯 Tournament Participants:');
    agents.forEach((agent) => {
        const status = agent.getStatus(marketData.agentBattlePrice);
        const strategy = STRATEGIES[Object.keys(STRATEGIES).find((key) => STRATEGIES[key].name === status.strategy) || ''];
        const health = agent.getHealth();
        console.log(`  ${agent.name}: ${strategy?.description || 'Unknown strategy'} | Starting Health: ${health} AGENT`);
    });

    // Run all rounds
    for (let round = 1; round <= TOURNAMENT_CONFIG.totalRounds; round++) {
        const result = await runRound(round, agents);

        // Eliminate agents (except final round)
        const eliminated = eliminateAgents(round, agents);
        result.agentsEliminated = eliminated;
        roundResults.push(result);

        // Wait a moment between rounds
        if (round < TOURNAMENT_CONFIG.totalRounds) {
            const breakTime = IS_TEST_MODE ? 5 : 30;
            console.log(`\n⏸️  ${breakTime} second break between rounds...\n`);
            await new Promise((resolve) => setTimeout(resolve, breakTime * 1000));
        }
    }

    // Final results and prize distribution
    console.log('\n🎊 TOURNAMENT COMPLETED! 🎊');
    console.log('============================');
    distributePrizes(agents);

    process.exit(0);
}

async function main() {
    try {
        await runTournament();
    } catch (error) {
        console.error('❌ Error running tournament:', error);
        process.exit(1);
    }
}

// Handle manual shutdown
process.on('SIGINT', () => {
    console.log('\n\n⏹️  Tournament manually stopped...');
    console.log('\n📊 CURRENT STANDINGS:');
    // Could show current standings here if needed
    process.exit(0);
});

// Start the game
main().catch(console.error);
