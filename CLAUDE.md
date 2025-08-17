# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Install dependencies

```bash
bun install
```

### Run the tournament (main application)

```bash
bun start       # Run the tournament
bun dev         # Run with watch mode for development
bun test        # Run in test mode (accelerated tournament)
bun tournament  # Run in production mode
```

### Legacy simulation mode

```bash
bun old         # Run the old index.ts simulation
bun old-dev     # Run old simulation with watch mode
```

## Project Overview

AIPump Agents Runner - A trading tournament system where AI agents compete in simulated cryptocurrency markets. The project simulates 6 different trading personalities competing across multiple rounds.

### Key Technologies

-   **Runtime**: Bun (fast all-in-one JavaScript runtime)
-   **Language**: TypeScript with strict mode enabled
-   **Blockchain Integration**: Viem for Ethereum interactions, AgentKit from Coinbase for agent capabilities
-   **Module System**: ESNext modules with `.ts` extension imports

## Architecture

### Main Components

1. **Tournament System** (`main.ts`)

    - Manages multi-round tournaments with eliminations
    - Handles agent initialization with AgentKit
    - Tracks portfolio performance and market dynamics
    - Distributes prizes based on final rankings

2. **Trading Agents** (`agents/AgentWrapper.ts`)

    - `TradingAgent` class wraps AgentKit functionality
    - Implements 6 distinct trading strategies (YOLO, Conservative, Momentum, Chaos, Degen, Sniper)
    - Each agent manages a portfolio of WETH and USDC
    - Strategies evaluate market conditions and make trading decisions

3. **Smart Contract ABIs** (`abis/`)
    - Contains contract interfaces for future blockchain integration
    - GameHookV4, GameManager, BettingPool contracts
    - Token contracts for AgentToken and BattleToken

### Trading Strategies

Agents use different trading personalities defined in `STRATEGIES` object:

-   **YOLO**: High risk, trades 30-50% of portfolio
-   **Conservative**: Low risk, never trades more than 10%
-   **Momentum**: Follows trends, adapts to market momentum
-   **Chaos**: Random trading patterns
-   **Degen**: Always buying, aggressive accumulation
-   **Sniper**: Waits for opportunities, makes large trades rarely

### Tournament Configuration

-   **Rounds**: 4 rounds with progressive eliminations
-   **Round Duration**: 10 minutes (production) or 1 minute (test mode)
-   **Trading Interval**: Every 5 seconds
-   **Starting Capital**: 0.01 ETH + 1000 AGENT TOKENs + 200 BATTLE TOKENs per agent
-   **Prize Distribution**: 100% for top position

## Environment Variables

Copy `env.example` to `.env` for configuration:

-   `CDP_API_KEY_ID` & `CDP_API_KEY_SECRET`: Coinbase AgentKit credentials (optional for development)
-   `NETWORK_ID`: Blockchain network (set to: sepolia for Ethereum Sepolia)
-   `ALCHEMY_API_KEY`: For RPC access to Ethereum Sepolia
-   Contract addresses and agent private keys for production deployment

## Ethereum Sepolia Addresses

AGENT_TOKEN=0xcd4a0b3b4ed6f1e01e8db4355476dc8cc199710e
BATTLE_TOKEN=0xc551e59a9e94f698e03ca4ccb84d475c6d31df6b
GAME_HOOK=0x2C9b0f8676F90b02Ff0a738428F6197e47Fe40C0
Pool_Manager=0xE03A1074c86CFeDd5C142C4F04F1a1536e203543
Pool_ID=0x46f32ee3f0d12f4e53a472b51cc804ff07e0819a7474e31be9e0b279117b8d48
GAME_MANAGER=0x3c8de4f46dba8ee74728c7519df7545103d60d48