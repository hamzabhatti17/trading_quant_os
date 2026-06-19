# Quant-OS AI Fine-Tuning Pipeline

This guide outlines the fine-tuning process for customized LLM models to drive AI-driven trading signal analysis and early exit evaluation in **Quant-OS**.

---

## 1. Overview & Objectives

In Quant-OS, we use AI to analyze signals and early exits retrospectively. When you collect a sufficient number of high-quality, validated trades (at least 100, ideally 500+), the system allows you to export this historical data.

By fine-tuning a custom model (such as `gpt-4o-mini`, `gpt-3.5-turbo`, or an open-source model like `Llama-3`), you:
- **Specialize** the model on your strategies' exact rules and market regime definitions.
- **Drastically reduce costs** by avoiding heavy, multi-turn reasoning prompts in production.
- **Improve Accuracy & Confidence** by matching your historical retrospective validations.

---

## 2. Dataset Formats

We support two distinct fine-tuning pipelines, conforming to standard multi-turn chat format (compatible with OpenAI, Anthropic, and Hugging Face).

### A. Signal Analysis Dataset (`signals`)
- **System Prompt**: Dictates the task of validating setups, rating confidence, and choosing to `take`, `skip`, or `wait`.
- **User input**: Contains the `SignalAnalysisContext` (strategy metadata, current signal metrics, real-time market regime, and strategy health metrics near the signal time, alongside the last 10 strategy historical signal outcomes).
- **Assistant Response**: Returns the ideal retrospectively determined `SignalAnalysisResult` (confidence score, professional reasoning, risk/supporting factors, and the optimal action).

### B. Exit Analysis Dataset (`exits`)
- **System Prompt**: Dictates the task of evaluating early exit accuracy.
- **User input**: Contains the `EarlyExitContext` (original signal entry/tp/sl boundaries, exit execution price, exit reason/zone type, post-exit maximum excursion metrics, and historical exits for comparison).
- **Assistant Response**: Returns the ideal `EarlyExitAnalysisResult` (exit quality rating, key takeaway lessons, pattern match identification, and full technical analysis).

---

## 3. How to Export Training Data

### Via UI Dashboard
1. Navigate to the **Strategy Manager** (`/strategies`).
2. Scroll to the **AI Fine-Tuning Pipeline** panel (visible when you have 100+ eligible closed signals).
3. Review your dataset size, estimated training cost, and quality breakdown.
4. Click **Export Training Data (JSONL)** or **Export Exit Analysis Data** to download the standard dataset.

### Via API Direct Stream
- **Export Signals**: `GET /api/ai/fine-tune/export?type=signals&strategy_id=[optional_id]`
- **Export Exits**: `GET /api/ai/fine-tune/export?type=exits`
- **Get Pipeline Stats**: `GET /api/ai/fine-tune/stats`

---

## 4. Standalone Dataset Quality Analyzer

We include a python script in `scripts/fine-tune-stats.py` to audit dataset balance, class distribution, and potential duplicate issues before pushing to training.

```bash
# Run analysis on your exported dataset
python scripts/fine-tune-stats.py --file quant_os_training_signals_2026-05-31.jsonl
```

### Script Output Checks:
- **Total valid samples** and parsing integrity.
- **Recommendation Distribution** (`take` / `skip` / `wait` balance).
- **Quality Check**: Percentage of labels carrying high confidence.
- **Potential Issues**: Warning flags for duplicate contexts, extreme class imbalances, or sub-optimal training sizes.

---

## 5. Training Your Custom Model

### Option A: OpenAI Fine-Tuning Dashboard (No-Code)
1. Go to the [OpenAI Fine-Tuning Platform](https://platform.openai.com/finetune).
2. Click **Create** and select your base model (e.g., `gpt-4o-mini`).
3. Upload your exported `.jsonl` file as the **Training data**.
4. Set hyperparameters (default auto-hyperparameters work extremely well):
   - **Epochs**: `3` (recommended for signal patterns).
   - **Batch size**: `auto`.
   - **Learning rate multiplier**: `auto`.
5. Click **Start Training**. Training takes between 10 to 40 minutes depending on dataset size.
6. Once complete, you will receive a custom model ID (e.g., `ft:gpt-4o-mini:quant-os::xxxx`).

### Option B: Hugging Face & Open Source (Llama-3 / Mistral)
You can train open-source models using platforms like **Predibase**, **MonsterAPI**, or custom scripts with **Axolotl** / **Unsloth**:
1. Upload the `.jsonl` file.
2. Select target base model (e.g., `meta-llama/Meta-Llama-3-8B-Instruct`).
3. Apply LoRA parameters:
   - **R**: `16`, **Alpha**: `32`.
   - **Target Modules**: `q_proj`, `v_proj`, `k_proj`, `o_proj`.
4. Run standard supervised fine-tuning (SFT).

---

## 6. Integrating the Custom Model Back Into Quant-OS

Once fine-tuned:
1. Update your API environment configurations:
   ```env
   # Enable AI features
   AI_ENABLED=true
   
   # Set the custom model ID in your preferred provider configuration
   OPENAI_API_KEY=sk-proj-...
   # (Configure the provider settings to route requests through your fine-tuned model ID)
   ```
2. Test signal execution to ensure the custom model's structured responses perfectly align with your trading parameters!
