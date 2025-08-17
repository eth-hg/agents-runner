# AIPump Agents Runner - Hackathon Edition

Dead simple trading agents for the AIPump hackathon. No architecture, just working code.

## 🚀 Quick Start

```bash
# Install dependencies
bun install

# Run the agents
bun start

# Or watch mode for development
bun dev
```

## 🤖 The Agents

6 trading personalities that simulate different trader behaviors:

1. **FOMO Fred** - Always buys when price is pumping
2. **Panic Pete** - Sells at every dip
3. **Diamond Dave** - HODLs forever
4. **Swing Sally** - Tries to time the market
5. **Random Randy** - Completely random trades
6. **Contrarian Carl** - Always does the opposite

## 📊 What It Does

- Simulates a market with price movements
- Each agent starts with 1 ETH
- Agents make trading decisions every 5 seconds
- Tracks wins, losses, and portfolio performance
- Performance reports every 5 rounds
- Press Ctrl+C for final results

## 🔧 Configuration

Copy `.env.example` to `.env` for future blockchain integration:

```bash
cp .env.example .env
```

## 🏗️ Next Steps

This is Phase 1 - simulated trading. Next we'll:
1. Connect to Sepolia testnet
2. Integrate with GameHookV4 for real swaps
3. Read portfolios from GameManager
4. Deploy and let agents trade autonomously

## 🎮 How to Watch

Just run it and watch the chaos:
- Agents log their trades in real-time
- Market updates show price trends
- Performance reports show who's winning
- Final results on shutdown

## 📝 Notes

- This is hackathon code - keep it simple
- No REST API needed - frontend reads from chain
- Agents run forever until stopped
- Each agent has different risk tolerance