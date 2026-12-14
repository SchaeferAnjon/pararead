#!/bin/sh
# 假 MinerU（端到端用）：认得仓库自带的两篇样本论文（sample/paper-a.pdf、paper-b.pdf），把真 MinerU 4 对它们的输出
# （sample/mineru/<篇>.<档>.md，录的命令见 sample/README.md）当成解析结果写出去，像真的一样一步步报进度。别的 PDF 照实报错退出。
# 参数和真的 mineru-kit 一样：parse <pdf> -o <输出.md> --tier flash|basic [...]
HERE=$(cd "$(dirname "$0")" && pwd)
pdf="$2"; out="$4"; tier="$6"
if grep -aq "(Streaming Graph Attention for) Tj" "$pdf"; then name=paper-a
elif grep -aq "(Attentional Narrowing Under Acute Stress:) Tj" "$pdf"; then name=paper-b
else echo "Error: 假 MinerU 只认样本论文（scripts/e2e/sample），这篇不是：$pdf" 1>&2; exit 2; fi
case "$tier" in flash) n=6;; *) n=12;; esac
i=0
while [ $i -lt $n ]; do sleep 0.1; i=$((i+1)); printf 'Layout Predict: %d%%|#| %d/%d\r' $((i*100/n)) $i $n 1>&2; done
# FAKE_MINERU_DELAY=<秒>：交结果前多等这么久（测 MinerU 晚到时已经开着重排看法，scripts/e2e/reflow-late.mjs）
[ -n "$FAKE_MINERU_DELAY" ] && sleep "$FAKE_MINERU_DELAY"
cp "$HERE/mineru/$name.$tier.md" "$out" || exit 1
echo "Parsed 1 input(s)." 1>&2
