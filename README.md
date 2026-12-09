# 交出去之前 · AI 说「做完了」——发出去之前，先过一遍，看它是不是真做了

**AI 跟你说「做完了、已验证」。你准备把它交给客户、同事，或发到公开仓库——发出去之前，先过一遍，看它是不是真做了。**

它只干两件事：

1. **查「已验证」到底有没有留痕**：命令输出、文件指纹、时间戳、退出码——只写一句「已完成」、后面什么都没有的，拦下来
2. **查有没有带不该带的东西**：本机路径、API 密钥、私钥、JWT、内部项目代号、私有仓库名、本机用户名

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

---

## 免费，MIT

代码 MIT。用得上就拿去，改规则、接进 CI、塞进 git hook 都行。

如果它替你拦下过一次，回来说一声是哪条拦的——这比 star 有用。

---

<sub>English: A single-file pre-send check for AI-generated deliverables. Catches local paths, API keys, private keys, JWTs, internal codenames, private repo names — and flags "已跑过/verified" claims that have no trace behind them. Zero deps, `node jiaochu.mjs file`. MIT.</sub>
