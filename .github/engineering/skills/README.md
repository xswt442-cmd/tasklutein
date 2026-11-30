# Skill 安装

`.github/engineering/skills/` 是源目录，Agent 仅从项目根目录的 `.agents/skills/<name>/` 发现并加载 Skill。**每个 Skill 自带安装脚本**，具体安装方式见各自的 `SKILL.md`。本文档说明全仓批量安装命令与通用要求。

三个 Skill 职责互不重叠：

| Skill | 职责 | 核心判断 |
| --- | --- | --- |
| `mypr` | PR 描述的结构与模板 | 如何向审阅者说明本次改动 |
| `mydocs` | 文档分层、事实保真与全文一致性 | 受众定位、事实依据与前后逻辑是否自洽 |
| `myshuohua` | 正式技术中文的用词、句式与段落复核 | 表达是否准确、完整且符合技术文档规范 |

`mydocs` 与 `myshuohua` 各自附带检查器，检查范围互不重叠。`lint-docs.mjs` 检查 README 标题与中英结构对应，`lint-shuohua.mjs` 检查分号、句长、段落长度、列表句数、完整句重复、术语写法与固定短语。

全文事实是否自洽、功能与限制有无冲突，仍须由 Agent 按 `mydocs` 人工复核，工具零告警不代表文档已验收。`myshuohua` 对高置信度的口语、营销词和黑话默认报 `error`，对依赖语境的句式报 `warning` 或 `info`。可使用 `--strict` 提高检查力度，但不得仅凭词表自动改写事实。

## 一条命令装全部

```sh
node .github/engineering/scripts/skills.mjs --check .
node .github/engineering/scripts/skills.mjs --apply .
```

`skills.mjs` 遍历 `skills/*/scripts/install.mjs`、转发参数并汇总退出码，新增 Skill 时无需修改该脚本。若只需安装单个 Skill，直接运行对应脚本：

```sh
node .github/engineering/skills/mypr/scripts/install.mjs --check .
node .github/engineering/skills/myshuohua/scripts/install.mjs --apply .
```

`--source` 用于显示当前源目录最近一次 Git 变更的提交与日期，不用于验证已安装副本的来源。

## 每个 Skill 都是自足目录

```
skills/mypr/
  SKILL.md                              含「安装与更新」，记录该 Skill 的安装说明
  scripts/install.mjs                   仅识别自身所在目录，不维护外部路径表
  repo/.github/PULL_REQUEST_TEMPLATE.md 镜像到仓库根目录
  CREDITS.md  agents/openai.yaml
```

安装映射规则如下：

| 源 | 目标 |
| --- | --- |
| `repo/` 之外的所有文件（不含 `scripts/install.mjs`） | `.agents/skills/<name>/` 下同名路径（含其他 `scripts/` 文件） |
| `repo/` 下的文件 | 仓库根目录下的同名路径（`mypr` 用于安装 PR 模板） |

安装脚本会自动遍历源目录，新增参考文件或检查脚本时无需更新路径清单。安装脚本仅同步源中存在的文件，不会自动清理旧版本遗留的多余文件，清理前须由仓库维护者核对。

## 三条要求

1. **逐字一致**：已安装副本须与源目录字节相同，修改规则应更新源目录后重新执行 `--apply`。项目自身的补充规则写入 `AGENTS.md`，不直接修改 `SKILL.md`。
2. **不用软链**：软链接在 Windows 下需要额外权限，且存在跨盘失效或打包丢失的问题，安装脚本会直接拒绝软链目标。
3. **保留 `my` 前缀**：统一使用 `mypr`、`mydocs`、`myshuohua` 命名，避免与 `.agents/skills/` 中项目自有或全局安装的同名 Skill 冲突，防止加载顺序不确定导致排障困难。

## 为什么不装到用户目录

`.agents/skills/` 随仓库提交，规则与代码共用同一次评审和回滚流程，更换设备、Agent 或协作者时无需重新配置。若安装到用户级目录，私有仓库的规范会带入无关项目，且无法通过 PR 审查变更。
