# 端到端的样本论文

`paper-a.pdf`（双栏 3 页：小节标题、引用链接、两个带编号的公式、一张图、一张表、参考文献）和 `paper-b.pdf`（单栏 1 页）是 `make.mjs` 按 `text.mjs` 里的字生成的，内容是虚构的，随仓库一起按 GPL 发。没给 `E2E_PAPER` / `E2E_PAPER2` 时端到端脚本用它们；脚本要找的字从 `index.mjs` 引。

`mineru/<篇>.<档>.md` 是真 MinerU（`~/.mineru-venv` 里的 mineru-kit，2026-12-13 录）对这两篇的输出，`fake-mineru.sh` 认出是样本时把它写出去，别的 PDF 照实报错。drive.mjs 在样本论文时默认用它（`E2E_MINERU=real` 改用装好的真 MinerU）。

改了 `text.mjs` 或 `make.mjs` 之后：

```
node scripts/e2e/sample/make.mjs
for p in a b; do for t in flash basic; do ~/.mineru-venv/bin/mineru-kit parse scripts/e2e/sample/paper-$p.pdf -o "$PWD/scripts/e2e/sample/mineru/paper-$p.$t.md" --tier $t; done; done
```

再看 `index.mjs` 里引的句子还在不在、在第几页。
