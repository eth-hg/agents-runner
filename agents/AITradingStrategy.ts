import { GoogleGenerativeAI } from '@google/generative-ai';
import { AgentKit } from '@coinbase/agentkit';
import type { MarketData, TradeDecision } from './AgentWrapper';

export class AITradingStrategy {
    private gemini: GoogleGenerativeAI;
    private model: any;
    private agentKit?: AgentKit;
    private personality: string;
    private tradingHistory: any[] = [];

    constructor(personality: string, agentKit?: AgentKit) {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            throw new Error('GEMINI_API_KEY not configured');
        }
        
        this.gemini = new GoogleGenerativeAI(apiKey);
        this.model = this.gemini.getGenerativeModel({ model: 'gemini-1.5-flash' });
        this.agentKit = agentKit;
        this.personality = personality;
    }

    async analyzeMarket(marketData: MarketData, portfolio: { agentTokens: number; battleTokens: number }): Promise<TradeDecision> {
        try {
            const prompt = this.buildPrompt(marketData, portfolio);
            
            const result = await this.model.generateContent(prompt);
            const response = await result.response;
            const text = response.text();
            
            // Parse AI response into trading decision
            const decision = this.parseAIResponse(text, portfolio, marketData);
            
            // Store in history for learning
            this.tradingHistory.push({
                timestamp: Date.now(),
                marketData,
                portfolio,
                decision,
                reasoning: text
            });
            
            // Keep only last 50 trades in memory
            if (this.tradingHistory.length > 50) {
                this.tradingHistory.shift();
            }
            
            return decision;
        } catch (error) {
            console.error(`AI analysis failed for ${this.personality}:`, error);
            // Fallback to safe decision
            return { action: 'HOLD', amount: 0, confidence: 0.1 };
        }
    }

    private buildPrompt(marketData: MarketData, portfolio: { agentTokens: number; battleTokens: number }): string {
        const recentHistory = this.tradingHistory.slice(-5);
        
        return `You are an AI trading agent with a ${this.personality} personality in a cryptocurrency trading tournament.

CURRENT MARKET DATA:
- AGENT/BATTLE Price: ${marketData.agentBattlePrice}
- Price History (last 5): ${marketData.priceHistory.slice(-5).join(', ')}
- Current Round: ${marketData.currentRound} of ${marketData.totalRounds}
- Time Remaining in Round: ${marketData.roundTimeRemaining} seconds
- Active Competitors: ${marketData.agentsRemaining}

YOUR PORTFOLIO:
- AGENT Tokens (Health): ${portfolio.agentTokens}
- BATTLE Tokens: ${portfolio.battleTokens}
- Total Value: ${portfolio.agentTokens * marketData.agentBattlePrice + portfolio.battleTokens}

PERSONALITY TRAITS (${this.personality}):
${this.getPersonalityTraits()}

RECENT TRADING HISTORY:
${recentHistory.map(h => `- ${h.decision.action} ${h.decision.amount} @ ${h.marketData.agentBattlePrice}`).join('\n')}

RULES:
1. AGENT tokens represent your health - if they drop too low, you risk elimination
2. You can BUY_AGENT (using BATTLE), SELL_AGENT (for BATTLE), or HOLD
3. Consider market momentum, round timing, and competition
4. Your goal is to maximize total portfolio value while maintaining enough AGENT health

RESPOND WITH A JSON DECISION:
{
  "action": "BUY_AGENT" | "SELL_AGENT" | "HOLD",
  "amount": <number between 0-100>,
  "confidence": <number between 0-1>,
  "reasoning": "<brief explanation>"
}

Analyze the market and make your trading decision:`;
    }

    private getPersonalityTraits(): string {
        const traits = {
            'YOLO': 'High risk tolerance, contrarian, makes large trades, seeks volatility, aggressive',
            'Conservative': 'Low risk, small trades, preservation focused, cautious, steady',
            'Momentum': 'Trend follower, adapts to market direction, medium risk, analytical',
            'Chaos': 'Unpredictable, random patterns, creates market noise, disruptive',
            'Degen': 'Always bullish, accumulates aggressively, high conviction, never sells',
            'Sniper': 'Patient, waits for perfect opportunities, makes rare but large trades, precision focused'
        };
        
        return traits[this.personality] || traits['Conservative'];
    }

    private parseAIResponse(text: string, portfolio: any, marketData: MarketData): TradeDecision {
        try {
            // Extract JSON from response
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                throw new Error('No JSON found in response');
            }
            
            const parsed = JSON.parse(jsonMatch[0]);
            
            // Validate and sanitize the decision
            const action = ['BUY_AGENT', 'SELL_AGENT', 'HOLD'].includes(parsed.action) 
                ? parsed.action as 'BUY_AGENT' | 'SELL_AGENT' | 'HOLD'
                : 'HOLD';
            
            let amount = Math.min(Math.max(0, Number(parsed.amount) || 0), 100);
            
            // Ensure we don't try to trade more than we have
            if (action === 'BUY_AGENT') {
                const maxBuyable = Math.floor(portfolio.battleTokens / marketData.agentBattlePrice);
                amount = Math.min(amount, maxBuyable);
            } else if (action === 'SELL_AGENT') {
                amount = Math.min(amount, portfolio.agentTokens);
            }
            
            const confidence = Math.min(Math.max(0, Number(parsed.confidence) || 0.5), 1);
            
            console.log(`🤖 ${this.personality} AI Decision: ${action} ${amount.toFixed(0)} tokens (confidence: ${(confidence * 100).toFixed(0)}%)`);
            if (parsed.reasoning) {
                console.log(`   Reasoning: ${parsed.reasoning.substring(0, 100)}...`);
            }
            
            return { action, amount, confidence };
        } catch (error) {
            console.error('Failed to parse AI response:', error);
            return { action: 'HOLD', amount: 0, confidence: 0.1 };
        }
    }

    // Use AgentKit for advanced operations if available
    async executeWithAgentKit(decision: TradeDecision): Promise<any> {
        if (!this.agentKit) {
            return null;
        }

        try {
            // AgentKit can provide additional context and execution
            // For example, it could check gas prices, slippage, etc.
            const context = await this.agentKit.run(
                `Execute a ${decision.action} trade for ${decision.amount} tokens with ${decision.confidence} confidence`
            );
            return context;
        } catch (error) {
            console.error('AgentKit execution failed:', error);
            return null;
        }
    }
}

export default AITradingStrategy;