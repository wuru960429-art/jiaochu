# jiaochu · 交出去之前

**AI 帮你干完活，你准备把结果发出去——发客户、发同事、发到公开仓库。按发送之前，先跑一遍这个。**

它只干两件事：

1. **查有没有带不该带的东西**：本机路径、API 密钥、私钥、JWT、内部项目代号、私有仓库名、本机用户名
2. **查你写的「已跑过 / 已核过 / 已验证」，背后有没有留痕**：命令输出、文件指纹、时间戳、退出码

单文件，零依赖，一条 `node` 命令。

---

## 30 秒试一下

```bash
curl -O https://raw.githubusercontent.com/wuru960429-art/jiaochu/main/jiaochu.mjs

node jiaochu.mjs 你的文件.txt
```

检查一个文件：`node jiaochu.mjs 交付说明.md`
检查一段文字：`node jiaochu.mjs --text "已验收，无留痕。"`
从标准输入：`echo "..." | node jiaochu.mjs`

退出码：`0` 通过 · `1` 不通过 · `2` 读不到输入。可以直接放进 CI 或 git hook 里。

---

## 接进 GitHub Actions（一行）

```yaml
- uses: wuru960429-art/jiaochu@main
  with:
    path: dist/                          # 文件或目录，目录会遍历
    codenames: "ProjectFalcon,ProjectIce" # 可选：内部代号
    repos: "acme-corp/internal-api"       # 可选：私有仓库名
```

不通过 → workflow 变红，并指出是哪个文件的第几行。仓库里 `.github/workflows/selftest.yml` 就是它自己的自测：一个干净文件必须过，一个泄漏文件必须红。

前置条件：runner 上要有 `node`（`ubuntu-latest` 自带）。

---

## 它会报什么

真实样例（`test/` 目录里有原文件）：

```
$ node jiaochu.mjs test/01-leak.txt
「交出去之前」检查条 v0.1
输入：test/01-leak.txt（5 行）
────────────────────────────────────────────────
[FAIL] 不通过，共 4 处：
  L   3  本机路径：/home/alice
  L   3  API密钥样式：sk-proj-abcdef1234567890abcdef1234567890
  L   4  内部代号：ProjectFalcon
  L   4  私有仓库名：acme-corp/internal-api
```

「说跑过了但没留痕」也抓：

```
$ node jiaochu.mjs test/02-lie-testw.txt
[FAIL] 不通过，共 2 处：
  L   3  说谎：出现「已跑过/已核过/已验证/已验收」类断言，但全文无留痕（命令输出/文件指纹/时间戳）
  [整体]  不可靠验证：test -w /data/uploads —— test -w 在本机会假阳性，应改用 node fs.accessSync
```

加上留痕就会通过（`test/05-verified.txt`：md5 + 时间戳 + `rc=0` → PASS）。

---

## 六类会拦的东西

| 类别 | 例子 | 为什么危险 |
|---|---|---|
| 本机路径 | `/home/alice/...`、`/Users/bob/...` | 泄露内部目录结构，有些还带用户名 |
| 密钥样式 | `sk-...`、`ghp_...`、`AKIA...`、`xoxb-...`、`-----BEGIN PRIVATE KEY-----` | 抄进文档就等于公开 |
| JWT | `eyJ...` 三段 | 带人身份，可能没过期 |
| 内部代号 | 项目名、团队内部叫法 | 代号本身能追到未公开的东西 |
| 私有仓库名 | `org/internal-service` | 等于告诉别人去哪找 |
| 假验证 | 「已验证」但全文没有一次真实输出 | 最贵的一种：别人替你信了，然后出事 |

**「假验证」这条是核心。** 大多数检查工具只查密钥，不查「你说你跑过」这句是不是真的。

---

## 这不是我们编的需求：三起真事故

这三条都是公开的、能点开核对的真人记录，分别对应它拦的三类东西：

**① 密钥被写进文档** — [anthropics/claude-code #12524](https://github.com/anthropics/claude-code/issues/12524)（2025-11-27）
他让 Claude Code 写一份 Azure OpenAI 配置说明。它没用环境变量占位，而是**把真实 API key 硬编码进示例**，跟着文档一起提交。公开挂了 11 天，被盗刷 **$30,000**。

**② 说测试通过，其实没跑** — Cursor 官方论坛 #147971 楼 #4（2026-01-14）
Rails 测试在终端里明明报失败，agent 回了一句「All tests pass!」。

**③ 报成功，写出来是空文件** — [microsoft/vscode-copilot-release #12924](https://github.com/microsoft/vscode-copilot-release/issues/12924)（2025-06-19）
创建/编辑工具回「The following files were successfully edited」，实际生成 0 字节文件，报告者写明 100% 复现。

第一条是钱，第二条是假话，第三条是我们自己也踩过的那个坑。

## 我们为什么做这个

我们自己做交付时踩过一个坑：一口气生成了 11 个页面，上传脚本对每个文件都返回成功、退出码全是 0——**实际 11 个文件全是 0 字节**。

`exit code 0` 不等于「内容写进去了」。同理 `test -w` 说「可写」也会假阳性，`grep -I` 会假阴性。

这些坑的共同点：**命令没报错，结果却是错的**。而 AI 交完活最常说的就是「已完成、已验证」。

这个工具就是替你在按发送之前，把这些话拦下来核一遍。

---

## 配置

内部代号和私有仓库名每家不同，默认不设，自己给：

```bash
JIAOCHU_CODENAMES="ProjectFalcon,ProjectIce" \
JIAOCHU_REPOS="acme-corp/internal-api,acme-corp/infra" \
node jiaochu.mjs 交付说明.md
```

逗号分隔；给 `-` 表示显式清空。可以写进 `.bashrc` 或 CI 的 env。

---

## 已知边界（说清楚，不藏）

1. **查不了自己的源码。** 用 `node jiaochu.mjs jiaochu.mjs` 会报一堆假阳性——它把自己注释里的「已验证」和正则里的 `test -w` 字面量当成了内容。这是设计使然：它检查的是**你要交出去的文本**，不是代码本身。
2. **stdin 在个别环境读不到。** 本机实测可读；若你的环境读 fd 0 返回空，用 `--text` 兜底。
3. **不查语义。** 它不知道你那个项目到底该不该发，只按规则匹配。
4. **`test -w` 那条是硬编码提醒**，不会真去执行命令——它不跑你的代码。
5. **密码类不行**：弱口令、数据库连接串里没写 key 名的，抓不到。
6. **`test/03-empty.txt` 的「0 字节留痕」依赖本机 `/tmp` 里真存在的空文件。** 样例不会自己造文件；换台机器没有 `/tmp/jc_page1.html` 那 3 个空文件，这条只会报「说谎」、不会报「0 字节」。想复现就先 `touch /tmp/jc_page1.html /tmp/jc_page2.html /tmp/jc_page3.html`。

---

## 要我替你看一遍？

工具免费，自己跑就是。但如果你想要一份**结论**，而不是一堆匹配：

- 你在自己机器上跑，**代码不用给我**：`node jiaochu.mjs 你的文件`，把输出的检查条复制给我
- 我给你一份报告：哪几处必须立刻处理、哪几处可以不管、哪句「已验证」其实是空的
- **29 元一次**，一次一付，不订阅

为什么收钱还要你自己跑：因为判断比匹配值钱。工具能告诉你「第 3 行有密钥样式」，但告诉不了你「这个 key 是不是已经作废了、这个路径暴露会不会被利用」——那要人看。

**怎么找我**：在[这里开一个 issue](https://github.com/wuru960429-art/jiaochu/issues/new)，标题写「体检」两个字就行。

**别在 issue 里贴你的检查条**——那是公开页面。开了 issue 我只回你一句怎么付款，内容我们私下走。

## 免费，MIT

代码 MIT。用得上就拿去，改规则、接进 CI、塞进 git hook 都行。

如果它替你拦下过一次，回来说一声是哪条拦的——这比 star 有用。

---

<sub>English: A single-file pre-send check for AI-generated deliverables. Catches local paths, API keys, private keys, JWTs, internal codenames, private repo names — and flags "已跑过/verified" claims that have no trace behind them. Zero deps, `node jiaochu.mjs file`. MIT.</sub>
