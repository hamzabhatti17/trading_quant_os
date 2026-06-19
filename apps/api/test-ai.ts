import { config } from './src/config';
import { GroqProvider } from './src/services/ai/groq-provider';
import { GeminiProvider } from './src/services/ai/gemini-provider';

async function testProviders() {
  console.log('AI Provider keys loaded:');
  console.log(`Groq Key 1: ${config.GROQ_API_KEY_1 ? 'Present' : 'Missing'}`);
  console.log(`Gemini Key 1: ${config.GEMINI_API_KEY_1 ? 'Present' : 'Missing'}`);

  const providerOpts = { maxTokens: 1000, timeoutMs: 15000 };

  if (config.GROQ_API_KEY_1) {
    console.log('\n--- Testing Groq Provider ---');
    const groq = new GroqProvider(config.GROQ_API_KEY_1, providerOpts);
    try {
      const res = await groq.analyzeSignal({
        strategy: { name: 'Test', version: 1, sessions: ['London'], rules_summary: 'Test rules', backtest_wr: 55, backtest_pf: 1.5 },
        signal: { pair: 'BTC/USDT', asset_class: 'crypto', entry_price: 60000, sl_price: 59000, tp_price: 62000, planned_rr: 2, session: 'London' },
        market: { current_price: 60000, market_regime: 'ranging', htf_bias: 'bullish', news_impact_level: 'none', atr: null },
        health: { recent_wr: 55, recent_pf: 1.5, deviation_from_bt: 0, r_capture_rate: 1 },
        history: []
      });
      console.log('Groq Success!', res);
    } catch (err: any) {
      console.error('Groq Failed:', err.message);
      if (err.status) console.error('Status Code:', err.status);
      if (err.body) console.log('Body:', err.body);
      console.error(err);
    }
  }

  if (config.GEMINI_API_KEY_1) {
    console.log('\n--- Testing Gemini Provider ---');
    const gemini = new GeminiProvider(config.GEMINI_API_KEY_1, providerOpts);
    try {
      const res = await gemini.analyzeSignal({
        strategy: { name: 'Test', version: 1, sessions: ['London'], rules_summary: 'Test rules', backtest_wr: 55, backtest_pf: 1.5 },
        signal: { pair: 'BTC/USDT', asset_class: 'crypto', entry_price: 60000, sl_price: 59000, tp_price: 62000, planned_rr: 2, session: 'London' },
        market: { current_price: 60000, market_regime: 'ranging', htf_bias: 'bullish', news_impact_level: 'none', atr: null },
        health: { recent_wr: 55, recent_pf: 1.5, deviation_from_bt: 0, r_capture_rate: 1 },
        history: []
      });
      console.log('Gemini Success!', res);
    } catch (err: any) {
      console.error('Gemini Failed:', err.message);
      console.error(err);
    }
  }
}

testProviders();
