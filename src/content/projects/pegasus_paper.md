---
name: "Fine-Tuning (Bayesian Tuning) PEGASUS on the Largest Context-Enriched Indonesian Abstractive News Summarization Corpus"
description: "Fine-tuning an Indonesian PEGASUS model on 286,277 JPNN.com news articles, covering async Playwright scraping, Cloud TPU v4-16 training, and Optuna Bayesian HPO."
date: 2026-04-01
cover: "./images/pegasus_paper.png"
coverAlt: "Indonesian PEGASUS abstractive news summarization model development showcase"
logo:
  image: "./images/logo-lawphobia.png"
  fallback:
    text: "P"
    bgColor: "bg-purple-500"
tags: ["Data Science", "Research", "NLP", "Parallel Computing", "TPU", "Optuna (Bayesian Tuning)"]
---

## Overview

---


> Scary Big Words Alerts!! 😱😱

First of all, shout out to Google TRC program. 


![Google TRC Program](./images/pegasus_paper/trc_emails.png)

Google TRC Program

The **Google TPU Research Cloud (TRC)** is a program by Google that provides researchers, students, and open-source developers with temporary free access to Cloud TPU compute on Google Cloud Platform (GCP). Instead of being bottlenecked by consumer GPU VRAM or notebook session caps, accepted projects receive dedicated TPU quota to run large-scale experiments.

Without this program, I wouldn't have been able to pursue my research in the first place. They even gave me a three-week extension after I spent the whole 30 day trials figuring out how the hell TPU VMs even work instead of actually training my model 😂

To be fair, this was my very first experience training a deep learning model on a distributed setup like TPU, let alone a multi-host TPU like TPUv4-16. Before applying for the program, I had already tried training the model on Kaggle, but it only provides single-host TPUs. I later found out that the code used for single-host and multi-host training isn't exactly identical. Hence the long initial exploration. 

This project started as my undergraduate thesis (*Tugas Akhir*) in Information Technology at Universitas Udayana (completed in 2025 and later published in *Jurnal Buana Informatika*, Vol. 17, No. 1, April 2026). My goal was to train an abstractive news summarizer for Indonesian by fine-tuning a pre-trained Indonesian PEGASUS checkpoint (`thonyyy/pegasus_indonesian_base-finetune`) on a large-scale corpus scraped from JPNN.com.


**"The Largest Context-Enriched Indonesian Abstractive News Summarization Corpus"** is indeed a bold claim 👀. To put the JPNN.com corpus in context against existing Indonesian news summarization benchmarks (with LipKey being the only prior dataset that also pairs articles with titles and keyphrases):
| Dataset | Size | Novel 1-gram (%) | Novel 2-gram (%) | Novel 3-gram (%) | Novel 4-gram (%) |
| --- | ---: | ---: | ---: | ---: | ---: |
| IndoSum (2018) | 18,764 | 3.1 | 10.8 | 16.2 | 20.3 |
| Liputan6 (2020) | 215,827 | 12.9 | 41.6 | 57.6 | 66.9 |
| LipKey (2022) | 105,537 | 7.5 | 25.2 | 35.1 | 40.9 |
| **JPNN.com (2025)** | **286,277** | **16.7** | **44.9** | **61.1** | **70.4** |

The JPNN corpus is more than twice the size of the LipKey corpus, and it also has higher levels of novel n-grams across the board.


In this project, I was experimenting with ways to improve the model performance without directly tinkering its architecture (like layer freezing). I focused on two approaches:

- **Informative Input (Context-enriched Input)** → Feeding the model structured metadata (the article's title and keyphrases) alongside the body text, demarcated with registered special tokens (`<TITLE>`, `<KEYPHRASES>`, `<sep>`, `<ARTICLE>`).
- **Hyperparameter Optimization/Fine-Tuning** → Using Optuna's TPE sampler to tune `learning_rate`, `weight_decay`, and `dropout_rate` instead of sticking with standard defaults.

The short version: **my research shown that input engineering beat hyperparameter tuning by an order of magnitude.** Adding structured context increased ROUGE-1 by +16.75% and ROUGE-2 by +27.25% on average, while 12 trials of Bayesian HPO only produced a marginal +1.21% ROUGE-1 bump. All notebooks, datasets, and trained checkpoints are open-sourced on [GitHub](https://github.com/Arthdrm/Bayesian-Tuning-PEGASUS-2025) and Hugging Face (`arthd24/pegasus_*_tpuv4-16`). The publication can be accessed here: [Publication](https://ojs.uajy.ac.id/index.php/jbi/article/view/12915).


## The Problems

---

Automatic text summarization broadly falls into two paradigms:

- **Extractive Summarization** → Selects and stitches together existing sentences directly from the source text. It is easier to keep factual, but often reads choppy and unnatural.
- **Abstractive Summarization** → Synthesizes and paraphrases the core message into new sentences, much like a human editor. It reads much more naturally, though it is significantly harder to model—especially in lower-resource languages like Indonesian.

From a data science and modeling perspective, this experiment tackled three concrete bottlenecks in Indonesian abstractive summarization:

1. **Unstructured, Truncation-Prone Inputs** → Feeding only raw article bodies into a Transformer capped at `512` tokens forces the encoder to infer the central theme from long prose alone, while risking truncation on multi-page news articles. Could prepending structured metadata (titles and keyphrases) give the encoder a stronger inductive bias?
2. **Hyperparameter Sensitivity vs. Input Engineering** → Fine-tuning a ~130M-parameter sequence-to-sequence model on a large corpus is expensive, and practitioners often debate whether to spend compute budget tuning optimizer/regularization hyperparameters (`learning_rate`, `weight_decay`, `dropout_rate`) or improving the input representation itself.


For the base architecture, I used PEGASUS (*Pre-training with Extracted Gap-sentences for Abstractive Summarization*), starting from a community Indonesian Base checkpoint (`thonyyy/pegasus_indonesian_base-finetune`) on Hugging Face (12 encoder layers, 12 decoder layers, hidden size 512, FFN size 3072, 32K vocabulary, ~130M parameters). What makes PEGASUS particularly well suited here is its pre-training objective, **Gap Sentence Generation (GSG)**: entire high-importance ("salient") sentences are masked out with `[MASK1]`, and the decoder learns to reconstruct them from the remaining document. In effect, PEGASUS practices summarization during pre-training.

![PEGASUS Architecture with GSG and MLM Objectives](./images/pegasus_paper/pegasus_architecture.png)

PEGASUS Architecture with GSG and MLM Objectives

Because Transformers perform best when pre-training and fine-tuning share the same language, starting from an Indonesian pre-trained checkpoint gave the model a strong foundation before any task-specific fine-tuning began.

## Scraping The News Articles

---

To test Informative Input properly, I needed a large Indonesian corpus that included titles, keyphrases (tags), article bodies, and human-written summaries. Existing public Indonesian summarization datasets did not consistently provide all of those fields together, so I built a two-stage asynchronous web scraper in Python using Playwright to collect three full years of JPNN.com articles (January 2021 to December 2023).

![Scrapping Flow](./images/pegasus_paper/scraping_flow.png)

Scrapping Flow

1. **Stage 1: Index Scraping** → Concurrently scraped JPNN's daily index pages across all 12 months of each year using `asyncio.gather`, clicking through `Next` buttons and retrying with a 2-second sleep on timeouts. That yielded 360,026 article URLs.
2. **Stage 2: Individual Article Scraping** → Visited each URL concurrently with `asyncio.Semaphore(7)` to avoid overwhelming my local device or triggering rate limits. For every page, Playwright extracted `title`, `body` (including multi-page paginated articles), `genre`, `date` (converting Indonesian month names to English), `keyphrases`, `summary`, and an `overlay` flag indicating whether an ad popup triggered a retry.

```python
# Limiting concurrent browser instances and batching 5,000 URLs at a time
sem = asyncio.Semaphore(7)

async def scrape_article_content(url):
    async with sem:
        async with async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page()
            # Extract title, body (across pagination), keyphrases, summary, and date
            # Up to 3 retries with 3-second backoff if an ad overlay blocks the page
```

To keep the scraper stable across hundreds of thousands of requests, I processed URLs in batches of 5,000 with a 20-second cooldown between batches.

At the end, I succesfuly retrieved around 360k articles spanning across multiple genres such as entertainment, politics, lifestyle and economy.

<aside>

💡 **Side-note:**
I originally added the `overlay` boolean column expecting ad popups to cause broken or empty scrapes that I would have to clean up later. Turned out none of the `overlay == True` rows had missing content after retries 😪

</aside>

## Data Cleaning

---

Raw scraped news data is full of noises: HTML entities, stray encoding artifacts like `Â`, pagination boilerplate, and summaries that are just copy-pasted from the first sentence. I divided the cleaning process into three different stages: Basic Cleaning, Text Cleaning, and Post-Text Cleaning.

![Data Cleaning Pipeline](./images/pegasus_paper/overall_pipeline.png)

Data Cleaning Pipeline

First, basic structural cleaning removed broken records and trimmed the schema:

- **Drop Nulls** → Removed 145 rows where scraping failed to capture a field (`360,026 → 359,881`).
- **Drop Duplicates** → Removed 106 duplicate `url` rows caused by retry loops (`359,881 → 359,775`).
- **Type Formatting & Column Filtering** → Parsed `date` to `datetime64[ns]`, converted stringified `keyphrases` back into Python lists with `ast.literal_eval`, and dropped non-modeling columns (`url`, `overlay`, `date`, `genre`), leaving `title`, `body`, `keyphrases`, and `summary`.

Next, every text column (`body`, `title`, `summary`, and each individual item inside `keyphrases`) passed through a 7-stage regex normalization function:

```python
def text_cleaning(input_string):
    lowercase = input_string.lower()
    remove_link = re.sub(r'(https?:\/\/)?([\da-z\.-]+)\.([a-z\.]{2,6})([\/\w\.-]*)', '', lowercase).replace("&amp;", "&")
    remove_accented = re.sub(r'[^\x00-\x7F]', ' ', remove_link)
    remove_parentheses = re.sub(r"([\(\|]).*?([\)\|])", r"\g<1>\g<2>", remove_accented)
    remove_punc = re.sub(r"[^a-z\d.,\s]+", ' ', remove_parentheses)
    remove_num_dot = re.sub(r"(?<=\d)\.|\.(?=\d)|(?<=#)\.", "", remove_punc)
    return re.sub(r'^\s*|\s\s*', ' ', remove_num_dot).strip()
```

Here is what each of the seven stages does:

1. **Lowercasing (`lowercase`)** → Converts all characters to lowercase so identical words with different capitalization (such as headlines, acronyms, or sentence-initial words) are normalized into a single representation.
2. **Link & HTML Entity Cleanup (`remove_link`)** → Strips out URLs and domain links (like embedded `jpnn.com` or `https://...` references) that carry no summarization value, and decodes `&amp;` back to `&`.
3. **Non-ASCII Removal (`remove_accented`)** → Replaces non-ASCII characters (including stray encoding artifacts like `Â` and smart quotes) with spaces to keep the character set clean.
4. **Parenthetical & Pipe Removal (`remove_parentheses`)** → Clears out text inside `(...)` or `|...|` (such as inline dates, photo credits, or editorial tags) while leaving the outer delimiters for the next punctuation pass.
5. **Punctuation Filtering (`remove_punc`)** → Removes all characters except lowercase letters, digits, periods, commas, and spaces, stripping leftover brackets, pipes, and miscellaneous symbols.
6. **Irrelevant Period Removal (`remove_num_dot`)** → Strips periods directly adjacent to digits (`1.`, `2.`, or decimals) and `#` so list numbering does not trick sentence tokenizers into false sentence splits during saliency analysis and evaluation.
7. **Whitespace Normalization (`re.sub(..., ' ', ...).strip()`)** → Collapses repeated spaces left behind by earlier substitutions into a single space and trims leading and trailing whitespace.

Finally, post-text filtering kept the dataset genuinely abstractive:

- **Removing Purely Extractive Summaries** → Checking `row['summary'] in row['body']` across all 359,775 rows revealed that 71,298 rows (nearly 20% of the corpus) had summaries copied verbatim from the article body. Dropping them brought the dataset to 288,477 rows and prevented the model from simply learning to copy-paste.
- **Removing Empty Strings & Empty Keyphrase Lists** → Regex cleaning turned 108 noisy entries (59 bodies and 49 keyphrase lists) into empty strings or lists (`288,477 → 288,369`).
- **Removing Short Articles** → Dropped any row where `body <= 50 words` (derived from `2 × mean_summary_length + 4 × std` so every article is at least 2x longer than its summary) or `summary <= 5 words`. That removed 2,092 rows, leaving **286,277 clean document-summary pairs** saved as `.parquet`.

## Designing Dataset Variants

---

Before splitting the **286,277** cleaned articles, I shuffled the corpus (`random_state=42`) to prevent chronological leakage across the 2021 to 2023 collection window. This ensured that seasonal events, shifting news topics, and editorial patterns were distributed evenly rather than concentrated in the test split. I then split the data 90/10 into training (**257,649** rows) and evaluation, and divided the remaining 10% evenly into validation and test sets.

To evaluate whether the model was genuinely paraphrasing rather than leaning on extractive copying, I used `CountVectorizer` with sparse CSR matrices to compute each summary's **Novel N-gram percentage** (1-4). This metric shows the ratio of n-grams in the reference summary $S$ that do not appear anywhere in the article body $B$:

$$
\text{Novel N-Gram (\%)} = \frac{|\text{ngrams}(S, n) \setminus \text{ngrams}(B, n)|}{\max(1, |\text{ngrams}(S, n)|)} \times 100
$$

Using this metric (specifically 4-grams, which are long enough to distinguish true paraphrasing from incidental overlap in common function words), I constructed two evaluation variants that share the **exact same `257,649`-row training set**:

- **Canon** → Retains the full, unfiltered validation (`14,314`) and test (`14,314`) splits, representing the natural abstractiveness distribution of the cleaned corpus (averaging `70.4%` novel 4-grams).
- **Xtreme** → Filters the validation (`5,595`) and test (`5,557`) splits to keep only samples with at least `90%` novel 4-grams, pushing the average to `97.6%`. Because both variants use the same training data, Xtreme acts as a controlled stress test for how well a model generalizes when extractive shortcuts are no longer viable.

| Variant | Train | Validation | Test | Novel 1-gram (%) | Novel 2-gram (%) | Novel 3-gram (%) | Novel 4-gram (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Canon** | 257,649 | 14,314 | 14,314 | 16.7 | 44.9 | 61.1 | 70.4 |
| **Xtreme** | 257,649 | 5,595 | 5,557 | 26.6 | 67.9 | 88.6 | 97.6 |

## Designing Input Schemes

---

With the dataset variants fixed, the next design question was what information the encoder should actually see. I compared two input formulations across both Canon and Xtreme variants:

- **Regular Input** → Feeds only the raw article body (`row['body']`) to the model, matching standard single-document summarization setups. Because longer news articles get truncated at the sequence limit, the model has to infer the central topic and key entities purely from the first 512 tokens of prose.
- **Informative Input** → Inspired by Koto et al.'s LipKey formulation, this scheme prepends the article's **title** and **keyphrases** ahead of the body text. Placing these high-signal metadata fields at the very start of the sequence guarantees they are never truncated away and gives the encoder explicit structural cues about what matters most in the article.

To help PEGASUS distinguish between metadata and prose, I registered four new special tokens in `PegasusTokenizerFast`: `<TITLE>`, `<KEYPHRASES>`, `<ARTICLE>`, and `<sep>` (used to separate individual keyphrases) and formatted each example as follows:

```python
def format_input(row):
    keyphrase_str = " <sep> ".join(row["keyphrases"])
    return (
        f"<TITLE> {row['title']} "
        f"<KEYPHRASES> {keyphrase_str} "
        f"<ARTICLE> {row['body']}"
    )
```

Here is a concrete side-by-side example comparing the two input schemes on the same news article:

| Regular Input | Informative Input |
| --- | --- |
| , jakarta lob 2 and pr group manager pt. bintang toedjoe andry mahyudi menyatakan pergantian musim membuat daya tahan tubuh kerap kali drop. bmkg menjelaskan bediding melanda sebagian selatan indonesia yang ... laporan bediding banyak dirasakan di wilayah tersebut. diperkirakan, bediding akan dialami hingga september 2025 cuaca yang bisa berubah drastis karena pancaroba serta bediding membawa sejumlah risiko kesehatan, terutama pada pernapasan. karena kelembapan udara yang rendah, tubuh jadi lebih rentan iritasi, terutama bagi mereka yang jarang bergerak aktif atau memiliki daya tahan tubuh rendah. | &lt;TITLE&gt; komix herbal hadirkan potek dance fest dalan kampanye edukasi kesehatan &lt;KEYPHRASES&gt; komix herbal &lt;sep&gt; bmkg &lt;sep&gt; batuk &lt;sep&gt; cuaca &lt;sep&gt; kampanye &lt;sep&gt; jakarta &lt;ARTICLE&gt; , jakarta lob 2 and pr group manager pt. bintang toedjoe andry mahyudi menyatakan pergantian musim membuat daya tahan tubuh kerap kali drop. bmkg menjelaskan bediding melanda sebagian selatan indonesia yang ... laporan bediding banyak dirasakan di wilayah tersebut. diperkirakan, bediding akan dialami hingga september 2025 cuaca yang bisa berubah drastis karena pancaroba serta bediding membawa sejumlah risiko kesehatan, terutama pada pernapasan. karena kelembapan udara yang rendah, tubuh jadi lebih rentan iritasi, terutama bagi mereka yang jarang bergerak aktif atau memiliki daya tahan tubuh rendah. |

Because adding four new special tokens expanded the tokenizer vocabulary from `32,104` to `32,108`, I resized PEGASUS's token embedding matrix with `model.resize_token_embeddings(32108)` before fine-tuning so each new delimiter received its own trainable embedding vector. Both input schemes were truncated and padded to `max_input_length = 512` and `max_target_length = 35`. 

## Training (Fine-Tuning) on a Cloud TPU v4-16

---

Crossing the two input schemes (Regular vs. Informative), two dataset variants (Canon vs. Xtreme), and two training regimes (Default vs. Bayesian HPO) produced 8 experimental scenarios in total.


![Eight-Scenario Modeling](./images/pegasus_paper/modeling_workflow.png)

Eight-Scenario Modeling

Fine-tuning a ~130M-parameter sequence-to-sequence model across 257,649 training samples (and doing it repeatedly across 8 scenarios plus 48 HPO trials) was not realistic on a single consumer GPU. I ran all training and evaluation in TensorFlow (`TFPegasusForConditionalGeneration`) on a GCP Cloud TPU `tpu-v4-16` in `us-central2-b`, which exposed 8 logical TPU cores across 2 TPU workers (4 cores per worker).

Initializing the distributed cluster followed TensorFlow's standard TPU bootstrap sequence:

```python
tpu = tf.distribute.cluster_resolver.TPUClusterResolver(tpu='tpu-v4-16', zone='us-central2-b')
tf.config.experimental_connect_to_cluster(tpu)
tf.tpu.experimental.initialize_tpu_system(tpu)
strategy = tf.distribute.TPUStrategy(tpu)
```

Working on a TPU VM (where the Python host and TPU device live on the same machine, unlike Colab's older TPU Node architecture) simplified data loading and debugging, but TPUs still enforce a few strict engineering constraints that shaped the entire notebook:

- **Static Shapes & `tf.data.Dataset` Pipeline** → XLA compilation happens implicitly on TPU (no need to pass `jit_compile=True`), which means every batch must have fixed static shapes. I padded all tokenized inputs to `512` and targets to `35` (`padding='max_length'`), converted Hugging Face datasets into immutable `tf.data.Dataset` objects in 10,000-row slices to avoid host RAM spikes, and batched them with `drop_remainder=True`, `.repeat()` on train, and `.prefetch(tf.data.AUTOTUNE)`.
- **Batching & Replica-Scaled Learning Rate** → Each core processed `INDIVIDUAL_BATCH_SIZE = 32`, giving a `GLOBAL_BATCH_SIZE = 256` across the 8 replicas via `strategy.experimental_distribute_dataset(...)`. Both `TFPegasusForConditionalGeneration` and `AdamWeightDecay` were instantiated inside `with strategy.scope():`, with the learning rate scaled linearly by replica count (`lr = base_lr * strategy.num_replicas_in_sync`, defaulting to `base_lr = 2e-5` and `weight_decay_rate = 0.01`).
- **Reducing Host Overhead With `steps_per_execution`** → Passing `steps_per_execution=15` (tuned between 10 and 20 across runs) inside `model.compile()` lets the TPU run multiple training steps per host round-trip, keeping the cores fed instead of idling on Python overhead.
- **Session Deadlocks & Keep-Alive Pings** → Two practical TPU headaches showed up early. First, failing to shut down a previous cluster connection properly can deadlock the TPU and trigger `FindAndLoadTpuLibrary failed with ABORTED` on `/tmp/libtpu_lockfile` ("The TPU is already in use by another process"). Preventing it meant always terminating the session cleanly when done, and recovering from it meant checking which process was holding `/dev/accel0` (`sudo lsof -w /dev/accel0`), stopping that process, and removing the stale lockfile (`sudo rm /tmp/libtpu_lockfile`) if the error persisted. Second, idle timeouts during long interactive analysis could drop the session, so I added a `keep_alive_distributed(interval=30)` helper that ran a tiny `@tf.function` dummy op across all replicas via `strategy.run(dummy_step)` every 30 seconds.
- **Resource Monitoring** → Unlike GPUs, where resource usage can be easily monitored through `nvidia-smi`, TPUs do not give us a quick utilization printout in the terminal. Following Google Cloud TPU guidance, I used GCP's host CPU utilization chart as a proxy to confirm that the input pipeline and TPU workers were actively running rather than stalled.

Evaluation was also distributed across the TPU rather than pulling the model back to CPU or a single GPU. I wrapped `model.generate(max_length=35, num_beams=1)` inside a `@tf.function` (`generate_step`), dispatched batches across all 8 cores with `strategy.run(generate_step, kwargs={"batch": batch})`, gathered predictions using `strategy.experimental_local_results(...)`, and then scored the decoded summaries with ROUGE and batched BERTScore (`bert-base-multilingual-cased`, `lang="id"`, 5,000 samples per batch).

## Bayesian Tuning With Optuna

---

For all runs, training was capped at 20 epochs with `EarlyStopping(monitor='val_loss', patience=3, restore_best_weights=True)` during HPO trials (and `patience=4` during final retraining). Metrics were logged to Weights & Biases (now CoreWeave), and final checkpoints were uploaded to Hugging Face Hub via `PushToHubCallback`.

For the 4 HPO scenarios, I ran SQLite-backed Optuna studies with 12 Bayesian (TPE) trials each, minimizing `val_loss` over three hyperparameters:

```python
def objective(trial):
    learning_rate = trial.suggest_float("learning_rate", 5e-6, 5e-5, log=True)
    weight_decay  = trial.suggest_float("weight_decay", 1e-2, 1e-1, log=True)
    dropout_rate  = trial.suggest_float("dropout_rate", 0.1, 0.5)
    # Build inside strategy.scope(), train on TPU v4-16 with EarlyStopping,
    # log to W&B, clear TPU/host memory, and return best val_loss
```

One crucial implementation detail inside the Optuna loop was calling a `clear_backend()` cleanup routine (`del model; gc.collect(); tf.keras.backend.clear_session()`) at the end of every trial. Without explicitly clearing the Keras graph and Python references between trials, repeated model builds could quickly exhaust TPU and host memory.

Each of the three tuned hyperparameters plays a distinct role when fine-tuning a pre-trained Transformer for abstractive summarization:

- **`learning_rate` (`0.000005` to `0.000050`, log-uniform)** → Controls how aggressively the optimizer updates model weights at each step (before linear scaling across the 8 TPU replicas). Since PEGASUS already starts from a pre-trained Indonesian checkpoint, a rate that is too high can disrupt its learned language representations, while a rate that is too low slows convergence.
- **`weight_decay` (`0.01` to `0.10`, log-uniform)** → Shrinks parameter magnitudes inside `AdamWeightDecay` to regularize training. Stronger weight decay discourages the model from memorizing surface phrasing in training articles, which matters most when generalizing to heavily paraphrased summaries.
- **`dropout_rate` (`0.10` to `0.50`, uniform)** → Randomly drops activations during training (applied identically to both `model.config.dropout` and `model.config.attention_dropout`) to reduce overfitting across PEGASUS's encoder, decoder, and attention layers.

**Tuning Results:**

![Hyperparameter Importance Graph](./images/pegasus_paper/hyperparameter_importance.png)

Hyperparameter Importance Graph

![Overall Parallel Coordinate Plot](./images/pegasus_paper/overall_parallel_coordinate_plot.png)

Overall Parallel Coordinate Plot

![Plot Breakdown](./images/pegasus_paper/parallel_coordinate_plot_breakdown.png)

Plot Breakdown

Looking across all 4 Optuna studies (48 trials total), a few consistent patterns emerged:

- **Learning Rate Dominated Sensitivity** → Optuna's parameter importance ranked `learning_rate` first in 3 out of 4 studies (0.68 on Regular Canon, 0.83 on Informative Canon, and 0.63 on Informative Xtreme), while `weight_decay` (0.52) led on Regular Xtreme.
- **Low Learning Rates Won Consistently** → Across all 4 studies, the sweet spot sat roughly between `0.000005` and `0.000015` (with the Informative Canon winner slightly above at `0.0000176`), while pushing above `0.000030` almost always produced the worst validation losses. A pre-trained PEGASUS checkpoint clearly prefers gentle updates during fine-tuning.
- **Dropout Showed No Universal Optimum** → Top-performing trials spanned nearly the entire search interval (`0.109` to `0.489`), landing high in Regular Canon (`0.41` to `0.50`), low in Informative Xtreme (`0.11` to `0.12`), and scattered across the range in Informative Canon. Within a 12-trial budget, dropout had no single reliable sweet spot.
- **Weight Decay Split Cleanly by Dataset Difficulty** → Canon winners favored light regularization (`0.011` to `0.012`), whereas Xtreme winners favored heavy regularization (`0.084` to `0.095`). On Regular Xtreme, the single worst trial actually paired a low learning rate (`0.000005`) with very low weight decay (`0.010`), explaining why `weight_decay` overtook `learning_rate` in importance on that harder split.
- **Small Loss Spread** → Within any single study, validation loss across all 12 trials only varied by roughly `0.016` to `0.025` (for example, `1.452` to `1.470` on Regular Canon and `1.238` to `1.258` on Informative Canon), showing early signs that tuning these three hyperparameters alone would only produce marginal performance gains.

## Final Results

---

Every model was evaluated on its corresponding test split, tracking lexical overlap (ROUGE-1, ROUGE-2, ROUGE-L, ROUGE-LSUM), semantic similarity (BERTScore F1), average generation length, and Extractive % (how often a generated summary appeared verbatim inside the article body):

![Model Performance Comparison: Regular vs. Informative Input and Non-HPO vs. HPO](./images/pegasus_paper/model_comparison.png)

Model Performance Comparison: Regular vs. Informative Input and Non-HPO vs. HPO

| Model | ROUGE-1 | ROUGE-2 | ROUGE-L | ROUGE-LSUM | BERTScore F1 | Gen Len | Extractive (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Regular Canon | 48.15 | 32.62 | 44.43 | 44.43 | 80.21 | 22.41 | 25.77 |
| Regular Canon Tuned | 48.70 | 33.15 | 44.99 | 44.99 | 80.40 | 22.19 | 24.94 |
| Regular Xtreme | 39.67 | 21.36 | 35.02 | 35.02 | 77.53 | 22.02 | 20.96 |
| Regular Xtreme Tuned | 40.28 | 21.88 | 35.63 | 35.63 | 77.77 | 21.61 | 18.66 |
| **Informative Canon** | **53.82** | **37.82** | **50.01** | **50.01** | **81.91** | 21.46 | 19.99 |
| Informative Canon Tuned | 53.67 | 37.81 | 49.92 | 49.92 | 81.88 | 22.08 | 22.29 |
| Informative Xtreme | 48.45 | 29.55 | 43.93 | 43.93 | 80.21 | 20.93 | 15.55 |
| **Informative Xtreme Tuned** | **49.65** | **30.85** | **45.12** | **45.12** | **80.55** | 20.77 | **14.97** |




Model Performance Comparison: Regular vs. Informative Input and Non-HPO vs. HPO


Three takeaways stood out from the benchmark:

1. **Informative Input delivered the largest gains, especially on hard abstractive articles.**
   - On Canon: `+5.32` pts (+10.9%) ROUGE-1, `+4.93` pts (+14.9%) ROUGE-2, `+5.25` pts (+11.7%) ROUGE-L, and `+1.59` pts (+1.9%) BERTScore F1.
   - On Xtreme: `+9.07` pts (+22.6%) ROUGE-1, `+8.58` pts (+39.6%) ROUGE-2, `+9.20` pts (+26.0%) ROUGE-L, and `+2.70` pts (+3.5%) BERTScore F1.
   - Average improvements: +16.75% ROUGE-1, +27.25% ROUGE-2, +18.58% ROUGE-L / LSUM, and +2.7% BERTScore F1.
   - It also made the model more abstractive: `Extractive %` dropped from 25.77% (Regular Canon) down to 19.99% (Informative Canon), and all the way to 14.97% on Informative Xtreme Tuned.

2. **Informative models were nearly 2x more resilient under extreme abstraction.**
   When moving from Canon to the much harder Xtreme test set, Regular models suffered an average drop of -17.2% ROUGE-1 and -34.2% ROUGE-2. Informative models only dropped -8.7% ROUGE-1 and -20.1% ROUGE-2.

3. **Bayesian HPO gave diminishing returns.**
   Across the 4 tuned models, 3 improved slightly and 1 (`Informative Canon Tuned`) actually dipped by `-0.15` ROUGE-1. Average gains were just +1.21% ROUGE-1, +2.10% ROUGE-2, +1.38% ROUGE-L, and +0.23% BERTScore F1. With a pre-trained PEGASUS checkpoint already sitting in a strong region of the loss landscape and only 12 trials across 3 hyperparameters, Bayesian tuning had limited room to move the score.

## Why It Worked: Saliency Analysis & Real Output Examples

---

To understand *why* prepending `<TITLE>` and `<KEYPHRASES>` helped so much, I ran a saliency analysis across all 257,649 training articles, using ROUGE against the ground-truth summary as a proxy for sentence importance (mirroring PEGASUS's own GSG pre-training):


![Saliency Comparison: Metadata vs. Article Body Sentences](./images/pegasus_paper/saliency_analysis.png)

Saliency Comparison: Metadata vs. Article Body Sentences


| Source Segment | ROUGE-1 | ROUGE-2 | ROUGE-L | ROUGE-LSUM |
| --- | ---: | ---: | ---: | ---: |
| **Title** | **45.93** | 26.28 | **40.71** | **40.71** |
| **1st Sentence of Body** | 42.05 | **28.17** | 38.50 | 38.50 |
| **Keyphrases** | 37.33 | 17.72 | 30.06 | 30.06 |
| **Average Body Sentence** | 16.57 | 6.51 | 14.22 | 14.22 |

The numbers explain the gap cleanly: the title actually carries higher saliency than the first sentence of the article on ROUGE-1 and ROUGE-L, and keyphrases are more than 2x as salient as an average body sentence. Placing them right at the front of the input concentrates the highest-signal information where the encoder's self-attention can latch onto it immediately.

Metrics only tell half the story, so I also inspected individual test predictions. Take a real test article about refill water safety education in Kebayoran Lama Selatan, Jakarta, whose opening paragraph starts with broad global water-access statistics (*"Lebih dari dua miliar orang di dunia masih kekurangan akses terhadap air minum yang aman..."*) before introducing the actual local event:

- **Ground Truth** → *"Air isi ulang belum tentu aman, warga Kebayoran Lama Selatan, Jaksel, dapat penyuluhan soal risiko dan cara meminimalisir kontaminasi."*
- **Regular Canon / Regular Canon Tuned / Regular Xtreme** → All three fell for the opening paragraph and copied the global statistics nearly verbatim (*"Lebih dari dua miliar orang di dunia masih kekurangan akses terhadap air minum yang aman. Dampaknya bukan hanya menyebabkan 1,4 juta kematian..."*), completely missing the local story.
- **Informative Canon** → *"Air isi ulang belum tentu aman untuk dikonsumsi, warga kebayoran lama selatan dapat penyuluhan dari yayasan jiva svastha nusantara."*
- **Informative Xtreme Tuned** → *"Air isi ulang belum tentu aman, warga kebayoran lama selatan dapat penyuluhan tentang cara meminimalisir kontaminasi bakteri."*

Notice how `Informative Xtreme Tuned` did not just locate the core story; it also synthesized *"kontaminasi bakteri"* by connecting the `bakteri E.coli` keyphrase with the body text. 

## Closing

---

Looking back at the months spent scraping, cleaning, and running TPU experiments, the main lesson from this work is one I still carry into every ML project: **data quality and input representation almost always beat hyperparameter tuning.** Filtering out 71K copy-paste summaries and giving PEGASUS explicit `<TITLE>` and `<KEYPHRASES>` structure moved the needle by +16.75% to +27.25%, whereas 12 rounds of Bayesian optimization barely nudged the score.

If I were to push this research further, I would expand the Optuna search budget beyond 12 trials, explore beam search and decoding-parameter tuning during distributed TPU evaluation, and run a human evaluation with newsroom editors to see how the generated summaries hold up in a real editorial workflow.

That's all, thank you for reading, see you in the next post 👋
