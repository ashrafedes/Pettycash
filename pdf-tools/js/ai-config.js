// AI Config for OpenRouter API — free models with fallback
// API key can be overridden in localStorage; built-in key is used by default
const DEFAULT_API_KEY = '';
window.AI_CONFIG = {
  get apiKey() {
    return localStorage.getItem('openrouter_api_key') || DEFAULT_API_KEY;
  },
  set apiKey(v) {
    localStorage.setItem('openrouter_api_key', v);
  },
  baseUrl: 'https://text.pollinations.ai/openai',
  models: ['openai-fast', 'gpt-oss', 'ovh-reasoning', 'openai'],

  ensureApiKey() { return true; },

  async chat(messages, onProgress) {
    if (!this.ensureApiKey()) {
      throw new Error('API key required. Get a free key at openrouter.ai');
    }
    let lastError = null;
    for (const model of this.models) {
      try {
        const res = await fetch(this.baseUrl, {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, this.apiKey ? { 'Authorization': 'Bearer ' + this.apiKey } : {}),
          body: JSON.stringify({ model, messages, temperature: 0.3, max_tokens: 2000 })
        });
        if (!res.ok) {
          const errText = await res.text();
          console.warn('Model ' + model + ' failed: ' + res.status, errText);
          lastError = new Error(res.status + ' ' + errText);
          continue;
        }
        const data = await res.json();
        if (data.choices && data.choices[0] && data.choices[0].message) {
          return data.choices[0].message.content;
        }
        lastError = new Error('No response from ' + model);
      } catch (err) {
        console.warn('Model ' + model + ' error:', err);
        lastError = err;
      }
    }
    throw lastError || new Error('All models failed');
  }
};
