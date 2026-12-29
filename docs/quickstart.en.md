# Quick start

[中文](quickstart.md) · **English**

## Your first comparison

1. **Enable the plugin.** Follow the [installation guide](../README.en.md#install) for `dsh-agent-compare`. In DSH Desktop, enable AgentCompare under **Plugins → Installed**, quit completely and reopen. For Web, restart the relevant DSH service and reload the page.
2. **Select A|B and type in the usual composer.** On first use, keep the recommended settings. Your current model makes two versions, Conservative and Bold, in a blind comparison with 30 minutes per version. If you have saved settings, check the summary above the composer.
3. **Try the results.** Ask “Explain how rainbows form to a child in three sentences.” Read both answers. To try live pages, choose **More settings → Try built-in example**. This uses a real model in a separate shop repository. Changes stay in the example project.
4. **Decide what to keep.** A [blind comparison](blind-comparison.md#english) reveals the models and styles after your pick. Select reasons or leave a note to guide the next turn. To write files to the project, inspect the differences, shared checks and target path, then confirm adoption. The plugin checks later edits and rehearses the change when needed. You can undo a successful adoption on the card.

## Compare more versions

- Choose **2–6 versions** above the composer. Compare different [styles](../README.en.md#styles) on one model, or pick a distinct configured model for each version and use one style.
- Open comparisons keep the selected order. Blind comparisons shuffle the versions and label them A–F. With focus in the comparison card, press `1` through `6` to focus an available version, or `0` for all. While at least three remain, set one aside and restore it later.
- Each additional version uses a separate copy and consumes model usage. Git projects include the current files. Outside Git, each version starts empty in a private workspace. See [folders and project types](workspaces-and-projects.md#english).

## Check usage before sending

Expand the estimate to see the expected input for each version and for the comparison. It counts the draft and attached conversation at roughly four ASCII characters or one other character per token and adds about 650 tokens per version for instructions. Tools, output and retries add to usage. With at least three completed versions for the same provider and model, the plugin shows the range and median of up to 20 recent local results with complete totals. Unrevealed blind picks stay out of this history.

Choose **Adjust token threshold** or open **More settings**. Thresholds are off by default. Set 1,000 to 50,000,000 tokens per version directly or use either converter.

- **Split total tokens**. Splitting 100,000 tokens across three versions sets 33,333 each. One token stays unallocated.
- **Convert an amount**. Enter your amount and the highest rate per million tokens across all models and token types in the same currency. For example, an amount of 1 at a rate of 5 split across two versions gives 100,000 tokens each. You supply the price. Only the per-version threshold is saved. Recalculate after changing the count, models or rates.

Each version counts cached tokens, warns at 80% and requests a stop at its threshold. Delayed reports can cause overruns. If totals are missing, stop manually. The conversion excludes extra fees. **This cannot cap your bill.**

For stopped previews or interrupted adoption, see [records and recovery](runs-and-recovery.en.md). To reclaim dependency copies, inspect [copy space](copy-cleanup.md#english). See the full guide’s version and compatibility sections for released features and known limitations.
