# Engineering Standards · 工程化规范

本目录提供通用工程化规则、模板与配套 Skill，供各项目仓库按需采用，不替代项目自身的工程事实与 CI。

## 内容导航

- [ENGINEERING_STANDARD.md](ENGINEERING_STANDARD.md)：公开仓库内容准入、文档归属、版本发行、双语 PR 和 Agent 约束。
- [ADOPTION.md](ADOPTION.md)：现有项目接入、验证与后续同步检查。
- [templates/AGENTS.md](templates/AGENTS.md)：英文版可移植 Agent 规则模板，使用前须按项目真实边界调整。
- [templates/CLAUDE.md](templates/CLAUDE.md)：Claude 兼容入口。
- [templates/CHANGELOG.md](templates/CHANGELOG.md)：按「新增 / 改进 / 修复」分类的中英双语 Changelog 样例。
- [templates/SECURITY.md](templates/SECURITY.md)：安全策略的权威模板。
- [templates/CONTRIBUTING.md](templates/CONTRIBUTING.md)：贡献指南的权威模板。
- [templates/RELEASE.md](templates/RELEASE.md)：通用发行及回滚操作说明。
- [skills/README.md](skills/README.md)：将 Skill 安装到项目 `.agents/skills/` 的说明、命名与一致性要求。
- [skills/mypr/SKILL.md](skills/mypr/SKILL.md)：按项目 PR 模板撰写内容的 PR Skill，**PR 模板正文位于 `skills/mypr/repo/.github/PULL_REQUEST_TEMPLATE.md`**。
- [skills/mydocs/SKILL.md](skills/mydocs/SKILL.md)：确定文档内容归属，核对事实保真、适用范围与全文一致性。
- [skills/mydocs/references/whole-document-review.md](skills/mydocs/references/whole-document-review.md)：全文一致性、断言适用范围与改后事实保真的审查清单。
- [skills/mydocs/scripts/lint-docs.mjs](skills/mydocs/scripts/lint-docs.mjs) 与 [rules.json](skills/mydocs/rules.json)：零依赖的结构检查器，检查 README 内部话题标题、二级标题数量及中英结构对应情况。
- [skills/myshuohua/SKILL.md](skills/myshuohua/SKILL.md)：检查正式技术中文的用词、动宾搭配、术语、句式与改后复核。
- [skills/myshuohua/scripts/lint-shuohua.mjs](skills/myshuohua/scripts/lint-shuohua.mjs) 与 [rules.json](skills/myshuohua/rules.json)：零依赖的词句检查器，覆盖分号、句长、段落长度、列表句数、完整句重复、术语写法和固定短语，并支持可选项目术语表。
- [skills/myshuohua/references/language-zh.md](skills/myshuohua/references/language-zh.md)：用词与句式审查参考，补充 lint 规则之外的常见语病、反例与改法。
- [scripts/release-notes.mjs](scripts/release-notes.mjs)：从目标版本 Changelog 提取发行说明的无依赖脚本。
- [scripts/skills.mjs](scripts/skills.mjs)：遍历每个 Skill 自带的安装脚本，检查或安装 `.agents/skills/`。
- [scripts/sync-community.mjs](scripts/sync-community.mjs)：检查或补建 SECURITY 与 CONTRIBUTING。
- [scripts/sync-engineering.mjs](scripts/sync-engineering.mjs)：从工程规范源仓库向产品仓库检查或同步 `.github/engineering/`（排除 `.canonical-source`）及 Skill。
- [tests/](tests/)：脚本自动化测试。

## 权责划分

1. **规范源仓库**：维护通用原则、通用模板与脚本源，并对其版本化管理。
2. **项目仓库**：项目内的 `AGENTS.md`、PR 模板、Skill、CHANGELOG、CI 与发行手册须在本地独立可用。当通用示例与项目实际行为冲突时，以已核实的项目实际行为为准。
3. **PR 职责分工**：工程规范规定原则，`.github/PULL_REQUEST_TEMPLATE.md` 规定正文结构，`.agents/skills/mypr/SKILL.md` 负责调查 Diff、解释最终实现并填写真实验证，三者格式须保持一致。
4. **显式传播与不可变性**：规范源的修改不会自动同步到产品仓库，同步后由各项目独立审查、测试并提交。历史 Tag 与已发布的二进制资产不得直接修改。

## 同步规范目录与 Skill

`skills/` 是源目录，Agent 仅从 `.agents/skills/<name>/` 加载。每个 Skill 自带 `scripts/install.mjs`，负责将自身及 `repo/` 下的镜像文件安装到目标位置。安装说明见各自的 `SKILL.md`，详细规则见 [skills/README.md](skills/README.md)。

从工程规范源仓库根目录执行：

```sh
node .github/engineering/scripts/sync-engineering.mjs --check /path/to/target-repo
node .github/engineering/scripts/sync-engineering.mjs --apply /path/to/target-repo
node .github/engineering/scripts/skills.mjs --check /path/to/target-repo
node .github/engineering/scripts/skills.mjs --apply /path/to/target-repo
```

`--check` 为只读检查，发现差异时以非零状态退出。`--apply` 执行写入，若目标路径存在本地改动则直接拒绝。`skills.mjs` 自动遍历分发，新增 Skill 时无需修改该脚本。

## 社区健康文件同步

`SECURITY.md` 与 `CONTRIBUTING.md` 由 GitHub 按固定文件名在 `.github/`、仓库根目录或 `docs/` 下查找，属于单名文件，不参与双语文档对。权威模板位于 `templates/`，本仓库 `.github/` 下的同名文件是与其字节一致的兼容副本，由 `tests/repository-layout.test.mjs` 校验。

在仓库根目录执行：

```sh
node .github/engineering/scripts/sync-community.mjs --check /path/to/target-repo
node .github/engineering/scripts/sync-community.mjs --apply /path/to/target-repo
```

`--check` 检查目标仓库的文件位置、唯一性与必需章节，不要求与权威模板逐字一致。受理范围、验证命令与发版入口由各产品仓按自身事实改写。`--apply` 仅在文件缺失时写入权威模板，不覆盖已有副本。位置重复或章节缺失的副本须人工处理。
