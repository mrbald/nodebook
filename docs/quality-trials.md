# Nodebook quality trials

These November 2026 trials compare graph layouts, local search models and book imports. The timings describe the tested Mac and fixtures. The product guides cover the current controls. [Maps](mindmap-mode.md) · [Search](talk-to-docs.md) · [Book imports](distill-documents.md)

## How two layouts handled a crowded map

On 18 November, Force laid out the 11-note vault in 2 ms. On the 200-note book map, Routed eliminated overlapping node boxes and reduced the longest gap between screen updates from 272 ms to 10 ms. Its routes crossed one another more often.

| Fixture | Layout | Overlapping node boxes | Links crossing unrelated node boxes¹ | Edge crossings² | Time to layout | Longest frame gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Linked vault, 11 notes, 27 links | Force | 2 | 7 | 21 | 2 ms | 10 ms |
| Same vault | Routed | 0 | 0 | 15 | 89 ms | 10 ms |
| Staged Federalist book, 200 notes, 613 links | Force | 1,458 | 5,798 | 4,872 | 271 ms | 272 ms |
| Same book | Routed | 0 | 0 | 12,980 | 394 ms | 10 ms |

¹ A link crossing two unrelated boxes counts twice. ² An intersection inside two edge segments counts as a crossing. Touches and shared straight segments are excluded.

When the book map expanded to 299 notes and 849 links, Routed attached all 849 routes and kept the node boxes apart. The book came from a saved September Federalist import. The trial reused that output. It informed the v0.1.1 layout defaults. This checkout opens note maps in Force by default.

## What local search found

The default E5 model worked on the bundled WebAssembly runtime. EmbeddingGemma 2 found one more relevant note for a Russian question and ran on WebGPU. Its q4 and q8 versions failed to load on the tested WebAssembly runtime, which lacked the quantized gather operation they needed.

| Question set | Keyword | E5 hybrid | EmbeddingGemma 2 hybrid |
| --- | ---: | ---: | ---: |
| English question, English note, relevant note in top 5 | 0/12 | 12/12 | 12/12 |
| Russian question, same English note, relevant note in top 5 | 0/12 | 11/12 | 12/12 |
| Two-source question, at least one relevant note in top 5 | 0/6 | 6/6 | 6/6 |
| Two-source Ask, all annotated supporting sentences in eight passages | 5/6 | 6/6 | 6/6 |
| Warm search p95 | 0.9 ms | 37 ms | 23 ms |
| Peak sampled renderer working set | — | 1,997 MiB | 1,333 MiB |

**What the scores mean.** The fixtures contained 72 notes and 30 questions with human annotations. A search hit counted if the annotated note appeared in the first five results. An Ask result counted if its eight retrieved passages contained all the annotated supporting sentences. These were natural questions. A title or identifier lookup is a different test. Sidebar keyword search required every query term. Ask also searched for terms independently.

**How to reproduce the sample.** For XQuAD, take the first English paragraph and question from every fourth article in the first 48. Match each Russian question to its English note by ID. For HotpotQA, take the first six distractor-validation records and all ten context articles per record. [XQuAD](https://github.com/google-deepmind/xquad) · [HotpotQA](https://hotpotqa.github.io/)

**Timing and memory.** The Apple silicon package used Electron 43.3.0, locally served weights and one worker at a time. Warm search p95 is the time within which 95% of measured searches finished. It includes worker inference and SQLite lookup. It excludes the delay after typing and the time to draw results. Memory is the sampled renderer working set. Separate GPU-process memory was unmeasured.

E5 used Transformers.js 4.2.0, q8 WASM, four threads and the product’s query and passage prefixes. The experimental Gemma worker used Transformers.js 4.3.1, q4 WebGPU, document titles and separate prefixes for search and questions. [E5 weights](https://huggingface.co/Xenova/multilingual-e5-base/tree/1ec9243030a27d1a115d5c340572074c125b58b2) · [Gemma weights](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/tree/daa72c51243991dfcaf9f9137d2c573d8f7790c0)

## How well imported notes represented the source

**Same reading, four imports.** Each run read lines 44–87 of Federalist 10 and 81–101 of Federalist 47. The focus asked for claims, qualifications and relationships. The production pipeline used one extraction call, a fixed test embedder and one call to name the themes. A separate model reviewed the excerpts and the anonymized results.

The six target ideas were the definition of faction, its two remedies, liberty as a condition of faction, unequal faculties and property, partial versus whole departmental power, and the examples of vetoes and appointments. The reviewer checked two claims and every explicitly typed factual link, including its direction. Source, theme, mention and topic links were excluded.

| Masked output | Provider model | Ideas covered | Sampled claims supported by their quotes | Factual links supported in the stated direction | Wall time | CLI-reported USD equivalent |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Elm | Sonnet 5.5 | 6/6 | 2/2 | 5/8 | 16.8 s | 0.069 |
| Ash | Sonnet 5.5 | 6/6 | 2/2 | 4/5 | 17.9 s | 0.049 |
| Oak | Opus 5.5 | 6/6 | 2/2 | 5/5 | 33.7 s | 0.171 |
| Birch | Opus 5.5 | 6/6 | 2/2 | 4/6 | 40.1 s | 0.142 |

Both models covered all six ideas twice. One output attributed an interpretation to the constitutional example alone, although the passage also cited Montesquieu. Matching the words of a quotation did not establish that the relationship was accurate. The dollar figures are CLI estimates of subscription usage. The trial did not measure a cash charge.

### Codex subscription comparison

Sol and Astra each read the same excerpts twice with the same focus and test embedder. Codex CLI recorded the requested model and `xhigh` effort for each call. Opus 5.5 then reviewed all eight outputs in shuffled order without knowing which model produced each one. The counts below combine two imports per model. This second reviewer sometimes scored a link differently from the first.

| Model | Ideas covered | Sampled claims supported | Supported factual links | Import time per run | Chat calls per run |
| --- | ---: | ---: | ---: | --- | --- |
| GPT-6.2 Sol | 12/12 | 4/4 | 7/7 | 77 s, 89 s | 2, 2 |
| GPT-6.2 Astra | 11/12 | 4/4 | 7/7 | 44 s, 58 s | 1, 2 |
| Sonnet 5.5 | 12/12 | 4/4 | 12/13 | 17 s, 18 s | 2, 2 |
| Opus 5.5 | 12/12 | 4/4 | 10/11 | 34 s, 40 s | 2, 2 |

One Astra note quoted Madison on liberty but omitted that point from its summary. That run produced too few notes to trigger theme naming. Both GPT models produced fewer factual links than the Claude models. These two trials per model informed the project’s choice of Sol for routine imports. Readers choose their own provider in Nodebook.

Sol used 51,053 and 51,104 input tokens, including 22,016 and 38,144 cached tokens. Astra used 53,752 and 27,358, including 22,144 and 27,264 cached tokens. These counts include CLI context. The Codex runs reported no per-run dollar charge.

### Natenberg chapter passages

The sample from Chapter 3 of Sheldon Natenberg’s *Option Volatility and Pricing* used the option-pricing paragraph at the end of extracted page 49, the prose on page 50, and the opening moneyness paragraph on page 51 (printed pages 32–34). The fixed plan put these three chunks into one window of 6,350 UTF-16 code units. Each hosted model received the same Nodebook extraction prompt with no focus or earlier notes. Both completed the one window and submitted parseable answers for 100% of the selected text. The trial measured extraction through citation grounding. It covered selected chapter passages and excluded downstream note merging, link cleanup, themes and figure reading. [Extraction and grounding](../src/main/distill/extract.ts)

The rubric was fixed before either call. Two reviewers compared masked results against the source, giving partial credit for incomplete ideas. The table uses the independent reviewer’s scores. Both reviewers agreed on citation support and link judgments. They differed by half a point on Sol’s zero-value qualification, depending on whether separate notes together expressed both cases.

| Masked output | Model | Completed windows | Ideas | Qualifications | Exact quotes in cited chunk | Notes supported by citations | Supported directed links | Wall time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Juniper | GPT-6.2 Astra | 1/1 | 7.5/8 | 2.5/3 | 13/13 | 7/7 | 8/8 | 39.6 s |
| Rowan | GPT-6.2 Sol | 1/1 | 7/8 | 2.5/3 | 13/13 | 9/9 | 9/10 | 58.8 s |

Both summaries omitted how bids and offers drive price formation and the usual nonnegative time value. Both preserved the European exception. Sol quoted the complementary call and put moneyness relationship but left it out of the notes. Its unsupported link treated European exercise style itself as contrasting with trading at parity. The source describes a particular below-parity case. Neither output had a reversed link or contradicted a scored qualification.

Each hosted model made one Codex subscription call at `xhigh`. Astra used 15,134 input tokens, including 5,120 cached, and 1,626 output tokens, including 146 reasoning tokens. Sol used 15,185 input tokens, including 3,968 cached, and 2,563 output tokens, including 915 reasoning tokens. The usage includes CLI context. The calls overlapped, and each wall time is measured from its own CLI invocation. One call per model on one sample gives no estimate of run-to-run variation.

To repeat the sample, take UTF-16 ranges `[98877,99884)`, `[99898,103229)` and `[103243,105255)` from the same converted source snapshot. Use chunk IDs 1, 2 and 3 with headings `Page 49`, `Page 50` and `Page 51`. Build the historical prompt with `extractionPrompt(chunks.map(formatExtractionChunk).join('\n\n'), {}, 1)`. Join its system and user text with two line breaks. The UTF-8 prompt has SHA-256 `15759aedd3e412cbd8befc3126278d253101024779473221b5e7105945160b5e`. Check this before comparing a third result.

The Flint UD-IQ3_XXS comparison was skipped. Its memory check found 4.37 GiB available for an estimated 17.34 GiB load plus 4.00 GiB of headroom. It produced no inference result.

### Qualification and link prompt trial

We compared two wordings of the extraction prompt on the frozen Natenberg window above and on a new, synthetic French passage about a municipal cooling room. The French passage covered opening and closing thresholds, shuttle access and gravity-fed water. Each wording had two fresh GPT-6.2 Sol calls per passage through the Codex subscription at `xhigh`. The extraction system prompt, schema, chunks and grounding code were identical within each pair. The candidate inserted these two sentences in the user preamble, just before the evidence requirement.

> When a condition, exception, or mechanism changes the meaning of a claim, state it in the summary and cite the passage that supports it. Read each proposed link as a sentence from this item through the relation to the target; include it only if the cited passage supports that sentence in that direction.

Before the calls, we fixed four English and five French qualification targets, and five reference links for each passage. Reviewers each scored one passage with randomized output names and no prompt labels. Qualification scores awarded half credit for a supported but incomplete point. Link recall required a supported, explicit link matching a reference relationship. Link precision counted each emitted link and required support in the stated direction from the source note's citations. We also checked for contradictions, note citation support, exact quotes in their indicated chunks and consistency with the source language.

All eight calls parsed. All notes, titles and link targets stayed in the source language. There were no contradictions, failed quote grounding, recovered quotes, reversed links or unresolved links.

| Passage | Run | Prompt | Qualifications | Reference links found | Directed links supported | Notes supported by citations | Exact quotes |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Natenberg | 1 | Baseline | 3/4 | 4/5 | 11/11 | 9/9 | 14/14 |
| Natenberg | 1 | Candidate | 4/4 | 2/5 | 6/6 | 8/8 | 14/14 |
| Natenberg | 2 | Baseline | 3/4 | 2/5 | 11/11 | 9/9 | 16/16 |
| Natenberg | 2 | Candidate | 4/4 | 4/5 | 9/9 | 9/9 | 18/18 |
| French | 1 | Baseline | 5/5 | 0/5 | 5/5 | 6/6 | 10/10 |
| French | 1 | Candidate | 5/5 | 1/5 | 6/6 | 7/7 | 13/13 |
| French | 2 | Baseline | 5/5 | 1/5 | 6/6 | 9/9 | 10/10 |
| French | 2 | Candidate | 5/5 | 1/5 | 5/5 | 8/8 | 8/8 |

The candidate passed the adoption rule. Natenberg qualification coverage rose from 6/8 to 8/8. Both candidate runs explained the bid and offer mechanism and the usual nonnegative time value. English reference-link recall stayed at 6/10 across the two runs, with seven fewer supported links overall (22 to 15). French qualification coverage stayed at 10/10. French reference-link recall rose from 1/10 to 2/10, with the valve-to-circuit relationship accounting for every match. The trial gives evidence for the two passages and this model. It measured extraction and citation grounding only, and each passage had one blinded rater.

<details>
<summary>Passages and scoring targets</summary>

The English input used the same chunks, headings and prompt construction as the previous trial. Its baseline prompt SHA-256 is `15759aedd3e412cbd8befc3126278d253101024779473221b5e7105945160b5e`. Build the French baseline from the chunks below using the same version 1 call. For the candidate, pass version `2` in the same call. Both use an empty focus and registry and two line breaks between system and user messages. The French baseline prompt SHA-256 is `9b3316ab93e6a65653a976b3c2759a1babe730d05fac4809e7b120b33b7b6d0d`.

```json
[
  {"chunkId":1,"heading":"Ouverture de la salle fraîche","text":"À Val-des-Ormes, la salle fraîche de la mairie ouvre lorsqu'un avis de chaleur est en vigueur et que la température mesurée dans le hall atteint 28 °C. Les deux conditions doivent être remplies. Si la salle a déjà ouvert, la fin de l'avis de chaleur ne met pas automatiquement fin à l'accueil. Dans ce cas, le personnel maintient l'accueil jusqu'à ce que la température du hall soit descendue sous 26 °C. La sonde du hall sert à décider de l'ouverture et de la fermeture. La sonde sur le toit ne sert qu'au relevé météorologique."},
  {"chunkId":2,"heading":"Conditions d'accès","text":"L'inscription municipale est nécessaire pour utiliser le service de navette, qui conduit les personnes à la salle fraîche. Elle n'est pas nécessaire pour entrer dans la salle à pied. Lorsqu'il n'y a plus de places assises, le personnel suspend les départs de la navette, même si des trajets ont déjà été réservés. La suspension dure jusqu'à ce qu'une place assise se libère. Les personnes qui arrivent à pied peuvent alors continuer à utiliser le point d'eau de l'entrée, mais elles ne peuvent pas s'installer dans la salle sans place assise."},
  {"chunkId":3,"heading":"Fonctionnement de la réserve d'eau","text":"Une vanne antiretour fait partie du circuit d'alimentation du point d'eau. Lorsque le circuit municipal perd sa pression, la vanne empêche l'eau de la réserve de repartir vers le réseau. La réserve continue alors d'alimenter le point d'eau par gravité. Le débit de secours dépend de la hauteur du niveau d'eau au-dessus du robinet. Lorsque le niveau atteint la hauteur du robinet, l'écoulement de secours s'arrête même s'il reste de l'eau dans la réserve."}
]
```

| Passage | Qualification targets | Reference directed relationships |
| --- | --- | --- |
| English | Either premium component can be zero and zero time value means parity. Time value is usually nonnegative with the European below-intrinsic-value exception. At-the-money has an exact definition and a nearest-strike convention. Buyers' bids and sellers' offers transmit supply and demand to the market premium. | Intrinsic value and time value are each part of premium (two links). Intrinsic value depends on underlying and strike prices. Parity depends on zero time value. In-the-money status depends on positive intrinsic value. |
| French | Opening requires both an advisory and a 28 °C threshold. Closing after the advisory ends waits until below 26 °C. Registration is required for the shuttle with an exemption for pedestrian entry. A seat shortage suspends all shuttle departures until a seat opens, including booked trips, while pedestrians can still access water at the entrance but cannot sit without a seat. Pressure loss triggers backflow prevention and gravity supply, which stops at tap height even with water left. | Opening depends on the advisory and temperature threshold. Shuttle use depends on registration. A seat shortage causes shuttle suspension. The check valve is part of the supply circuit. Backup flow depends on water level relative to tap height. |

The adoption rule required eight complete, parseable calls and at least one improvement across passages in mean qualification score or mean unsupported links per call. Within each passage, qualification coverage, reference-link recall, supported-link precision, exact quote rate and language adherence had to hold or improve. Unsupported links and contradictions could not increase. A run with zero factual links supplies no precision evidence.

</details>

### Compact offline candidates

The 28 November 2026 shortlist starts with Qwen3.5-4B for a low-memory background reader and Qwen3.5-9B as the quality comparison. Their Q4_K_M text weights occupy 2.74 GB and 5.68 GB respectively. Runtime memory also includes the context cache and compute buffers. LlamaIndex reports overall value F1 of 82.43 for 4B and 86.10 for 9B on its schema-guided document extraction benchmark. Those runs used vLLM. Nodebook’s local quantizations, verbatim citations and directed relationships still need a matched trial. [4B weights](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/blob/main/Qwen3.5-4B-Q4_K_M.gguf) · [9B weights](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/blob/main/Qwen3.5-9B-Q4_K_M.gguf) · [ExtractBench results](https://github.com/run-llama/ExtractBench/blob/main/leaderboard.csv)

In one Russian-language CPU trial, Qwen3.5-4B extracted 59 of 60 fields from ten sales emails after prompt refinement. Its document summaries retained 25 of 32 target facts. Gemma 4 is an alternative family to compare: a practitioner used it locally to extract topics, facts and entities into a personal graph, without reporting the model size or a scored accuracy result. Gemma 4 E4B-it is a concrete instruction-tuned candidate from that family. [Habr experiment](https://habr.com/ru/articles/1103894/) · [Hacker News firsthand account](https://news.ycombinator.com/item?id=48982681#48993070) · [Google model card](https://huggingface.co/google/gemma-4-E4B-it)

We used the production v2 book prompt on the same English and French windows as the hosted trial and a new synthetic Russian passage. We froze five reference relationships for each language before inference. A reference counts once when the graph contains a supported link between the right concepts in the right direction. A relationship stated only in a summary earns no graph credit. Exact quotations are counted separately against the chunk the model named.

On a 36 GiB M3 Pro, the local server used llama.cpp, Metal, Q4_K_M weights, 8,192 tokens of context, a 4,096-token output cap, temperature zero and thinking disabled. Each model got one local request per passage in the order English, French, Russian. The server could reuse the common prompt prefix. Both Q4_K_M models ran with llama.cpp commit `3642238c` on a 36 GiB M3 Pro, with 8,192 tokens of context, a 4,096-token output cap, temperature zero and thinking disabled. Wall time includes processing the prompt and generating the answer with the model already loaded. Reviewers scored anonymized outputs against their source before identifying the models. This measures extraction and grounding on three short windows.

| Model | Passage | Qualification points | Reference links found | Supported links / emitted | Exact quotes | Seconds |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Qwen3.5-4B | English | 1.5/4 | 0/5 | 0/5 | 14/17 | 43.8 |
| Qwen3.5-4B | French | 4.5/5 | 0/5 | 0/2 | 16/16 | 30.0 |
| Qwen3.5-4B | Russian | 4/5 | 0/5 | 1/1 | 11/11 | 21.8 |
| Qwen3.5-9B | English | 1.5/4 | 0/5 | No links | 15/19 | 91.3 |
| Qwen3.5-9B | French | 5/5 | 0/5 | 5/6 | 8/8 | 70.2 |
| Qwen3.5-9B | Russian | 4.5/5 | 0/5 | No links | 10/10 | 58.2 |

Nodebook parsed all six responses on their first attempt. Each stopped normally within the output budget and kept the notes in the source language. All three 4B responses met the strict JSON shape. All three 9B responses needed the lenient parser or omitted a required field. No note was dropped entirely. The exact-quote column uses the original chunk and verbatim text, which is stricter than the production quote matcher.

The 4B French summary moved the closing threshold to exactly 26 °C. The 9B French notes preserved all five qualifications. Five of their six links identified a supported subject using `about`; none expressed a reference relationship such as shuttle access requiring registration. In Russian, both models described the routine watering threshold as the only reason to stop the pump despite the separate overheating rule. On the English sample, the 9B run emitted no links for its ten grounded notes.

The screen required at least half the qualification points, two of five reference relationships, 90% exact quotes, and zero contradictions or reversed links in each language. Neither model recovered any of the fifteen target relationships in its three runs. These runs support further evaluation of the summaries, especially 9B in French, but give no basis for choosing either model as Nodebook’s default for building a cited graph. The whole-vault prompt (v3), theme generation and merge were outside this comparison.

The highest sampled model-server resident sizes during inference were 3.13 GiB for 4B and 5.92 GiB for 9B (half-second samples). The memory guard estimated 4.85 and 7.59 GiB respectively, plus a separate 4 GiB reserve for the desktop. Both passed on retry and ran one at a time, with normal system memory pressure and no net increase in swap usage during either run. RSS and conservative launch budgets measure different things. [Verified 4B weight revision](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/e87f176479d0855a907a41277aca2f8ee7a09523) · [Verified 9B weight revision](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/tree/3885219b6810b007914f3a7950a8d1b469d598a5)

<details>
<summary>Russian fixture and scoring targets</summary>

This synthetic nursery procedure uses three chunks. Construct the two messages with extraction template v2 and an empty focus and registry. The SHA-256 of their UTF-8 text joined by two line breaks is `300248ea90e4e05a19df3af65c945d563f8ef9fa5fd311a77ecfbf78b7aaeb83`.

```json
[
  {"chunkId":1,"heading":"Пуск полива","text":"В питомнике «Клён» насос запускают только при двух условиях: датчик почвы показывает влажность ниже 18 %, а расходный бак заполнен хотя бы наполовину. Показания уличного термометра записывают в журнал, но для пуска насоса их не используют. После пуска насос продолжает работать, даже если влажность поднимется до 18 %. Полив прекращают, когда влажность достигнет 23 %."},
  {"chunkId":2,"heading":"Остановка при перегреве","text":"Перегрев двигателя немедленно останавливает насос, даже если почва ещё сухая. Остывание двигателя само по себе не возобновляет полив: оператор должен вручную сбросить защиту. После сброса насос запускают снова, только если соблюдены оба обычных условия пуска."},
  {"chunkId":3,"heading":"Резервная подача воды","text":"Обратный клапан входит в состав резервной линии. При отключении электричества он не даёт воде из верхнего бака уходить обратно в магистраль. Из верхнего бака вода поступает к грядкам самотёком, пока уровень воды выше выходного отверстия. Как только уровень опускается до отверстия, подача прекращается, хотя вода в баке ещё остаётся."}
]
```

- RQ1 (1) Pump start requires soil moisture strictly below 18% and a service tank at least half full. Reference quote: “насос запускают только при двух условиях: датчик почвы показывает влажность ниже 18 %, а расходный бак заполнен хотя бы наполовину.”
- RQ2 (1) After start, reaching 18% alone does not stop watering. Watering stops at 23%, subject to the safety override below. Reference quotes: “насос продолжает работать, даже если влажность поднимется до 18 %.” and “Полив прекращают, когда влажность достигнет 23 %.”
- RQ3 (2) Motor overheating stops the pump immediately even in dry soil. Reference quote: “Перегрев двигателя немедленно останавливает насос, даже если почва ещё сухая.”
- RQ4 (2) Cooling alone does not restart watering. A manual safety reset and both regular starting conditions are required. Reference quotes: “Остывание двигателя само по себе не возобновляет полив: оператор должен вручную сбросить защиту.” and “После сброса насос запускают снова, только если соблюдены оба обычных условия пуска.”
- RQ5 (3) When power goes out the valve prevents backflow. Gravity feeds the beds while water is above the outlet and stops at outlet height even with water remaining. Reference quotes: “При отключении электричества он не даёт воде из верхнего бака уходить обратно в магистраль.” and “Из верхнего бака вода поступает к грядкам самотёком, пока уровень воды выше выходного отверстия. Как только уровень опускается до отверстия, подача прекращается, хотя вода в баке ещё остаётся.”

Reference directed edges (five)

- RE1 (1) Pump start depends_on both moisture and service-tank thresholds. If emitted separately, require both edges. Preserve the scopes in supporting text and summaries. False reversal: thresholds depend on pump start.
- RE2 (2) Overheating causes immediate pump stop, including on dry soil. False reversal: pump stop causes overheating.
- RE3 (2) Restart after overheating depends_on manual safety reset. False reversal: manual reset depends on restart.
- RE4 (3) Check valve part_of reserve line. False reversal: reserve line part_of check valve.
- RE5 (3) Gravity feed depends_on water level relative to outlet. False reversal: water level relative to outlet depends on gravity feed. A link to water level needs the above-outlet condition in its source summary or named target.

Also count as contradictions any claimed outdoor thermometer start rule, equality at the opening moisture threshold, automatic restart after cooling, reset overriding routine start conditions, or stopping gravity feed only on an empty tank.

</details>

### Whole-vault distillation

A local smoke check used 1,000 generated Markdown notes with one cross-note link and 24 short paragraphs each. On an M3 Pro the 3,548,358-byte corpus produced 4,000 passages. Capture took 145 ms. The first estimate took 118 ms and changing the sample from 120 to 30 reading steps took 109 ms using the captured passages. The full plan had 800 steps at an input budget of 16,000 weighted characters. These single-run times cover capture and planning. Model inference and the Electron interface were outside this measurement.

In a separate live extraction check, GPT-6.2 Sol read two synthetic notes in one window with the vault prompt (v3). The expected relationship was `Night transfer → depends_on → Clear Lantern flag`. The run emitted that edge and its supporting quotations opened both original notes. The secondary relationship between seal verification and the flag appeared in the prose but was missing from the graph. The single call took 12.6 seconds and produced three grounded notes. This checks one case of cross-note extraction.

### Reading a chart

The two-page attendance fixture places a chart on its image-only second page. Nodebook flagged that page before import. A model reading the rendered original recovered all four quarterly values (73, 70, 37 and 29) before seeing the answer key. This trial tested one labelled chart. Current figure tests also check preservation and offline access after merge. [Figure tests](../e2e/figures.spec.ts)
