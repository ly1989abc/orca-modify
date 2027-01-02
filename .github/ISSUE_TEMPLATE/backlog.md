---
name: 需求收集池登记（backlog）
about: Yard 非紧急需求/缺陷入池登记（先查重，不立即开发）
title: ''
labels: ['backlog']
---

<!-- Yard 需求收集池：非紧急需求/缺陷先入池（backlog 标签），同模块/文件面 ≥2 条或同主题在派发时合并为一个批次规格（1 worker/分支/MR，逐条验收）；紧急例外（P0 故障/数据丢失/安全/阻塞发布/owner 明示立刻做）不入池、直接派发。默认分支 main 为上游镜像（只 fast-forward），GitHub 新建 issue 界面不渲染本模板：入池请用 gh issue create 按下列字段填写；若默认分支改为 fork/stable，本模板自动生效。查重：https://github.com/ly1989abc/orca-modify/issues?q=is%3Aissue+label%3Abacklog -->

**来源/日期**：（谁、何时提出，如 owner 2026-12-23）

**问题或需求**：（一句话说清要什么 / 坏在哪）

**场景/复现**：（什么场景出现、如何复现；bug 必填）

**验收标准**：（逐条可验证的结果）

**模块/文件面**：（大致模块或文件；不确定写「待定位」）

**优先级**：P0/P1/P2/P3（建议值）

**重复/关联**：（查重结论：无重复 / 重复 #N / 关联 #N）
