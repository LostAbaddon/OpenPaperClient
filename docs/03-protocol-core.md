# 03 · 协议核心库（opp-core）

`opp-core` 把 [OpenPaperProtocol 1.0.0](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md) 的规则落成纯函数：五端与网页后台共用，不依赖 DOM、Node 或 React。

依赖限定：`@noble/ed25519`（Ed25519）、`@noble/hashes`（SHA-256）、`canonicalize`（RFC 8785 JCS）、自写 union-find 与数值函数。不得引入任何网络或存储访问。

---

## 1. 数据类型

字段定义以协议为准，下面是库内类型（`ts` 代码块为契约，不是实现）：

```ts
type Base64Url = string;      // 无填充
type Rfc3339Utc = string;     // YYYY-MM-DDTHH:MM:SSZ
type KeyId = string;          // k_<16 chars>
type PaperId = string;        // doi:… | arxiv:… | web:… | opp:sha256:…

interface Sig { alg: 'Ed25519'; key_id: KeyId; value: Base64Url }

interface PublisherKey { key_id: KeyId; alg: 'Ed25519'; public_key: Base64Url; valid_from: Rfc3339Utc; valid_until: Rfc3339Utc | null }
interface Member { key_id: KeyId; name: string; role: 'publisher'|'rater'|'both'; valid_from: Rfc3339Utc; valid_until: Rfc3339Utc | null; authorized_by: Sig }
interface Rotation { old_key_id: KeyId; new_key_id: KeyId; at: Rfc3339Utc; sig_old: Sig; sig_new: Sig }
interface RevokedKey { key_id: KeyId; revoked_at: Rfc3339Utc; reason: string }

interface PublisherFile {
  schema: 'opp.publisher/1.0.0'; id: KeyId; kind?: 'individual'|'organization';
  display_name: string; contact?: { url?: string|null; email?: string|null };
  organization?: { ror: string|null; domains: string[]; verification_url?: string };
  issued_at: Rfc3339Utc; keys: PublisherKey[]; members?: Member[]; rotations?: Rotation[];
  revoked_keys: RevokedKey[]; sig?: Sig;
}

interface Author { name: string; family?: string; given?: string; orcid?: string; affiliation?: string; ror?: string;
                   identities?: { host: string; username: string; url?: string }[] }

interface Version { stage: 'preprint'|'published'|'revised'|'other'; doi?: string; arxiv?: string; url?: string;
                    venue?: string; published_at?: Rfc3339Utc }

interface Entry {
  entry_id: string; paper_id: PaperId; title: string; authors: Author[]; published_at: Rfc3339Utc;
  publisher_role: 'author'|'representative'|'third_party';
  status?: 'active'|'retracted'|'withdrawn'; status_changed_at?: Rfc3339Utc; status_reason?: string;
  identifiers?: { doi?: string|null; arxiv?: string|null; url?: string|null; pdf?: string|null };
  versions?: Version[]; venue?: string|null; year?: number;
  publication?: { volume?: string; issue?: string; pages?: string; publisher?: string; issn?: string };
  license?: string; categories: string[]; abstract?: string; contents?: EntryContent[]; note?: string;
}

/** 论文正文：可多份、多种格式（Markdown / PDF / Word .docx / LaTeX 源码 / Lean 源码） */
type EntryContentFormat = 'markdown' | 'pdf' | 'docx' | 'latex' | 'lean';
interface EntryContent {
  format: EntryContentFormat;
  path?: string;      // 仓库内正文文件：papers/<entry_id>/<原文件名>
  size?: number;      // 文件字节数（有 path 时必填，≤ 32 MB）
  sha256?: string;    // 文件 sha256（有 path 时必填；签名覆盖它，文件被换即对不上）
  name?: string;      // 原文件名（显示 / 下载用）
  text?: string;      // 历史内联文本（仅旧条目读取兼容，新发布不产生）
}

interface PapersFile { schema: 'opp.papers/1.0.0'; id: KeyId; issued_at: Rfc3339Utc; entries: Entry[]; sig?: Sig }

正文规则（`contents[]`，一个条目最多 10 份）：
- **正文就是仓库里的真实文件**：每份正文都落在 `papers/<entry_id>/<原文件名>` 下（文件名保留原文，只净化路径分隔符、控制字符与空白），与 `papers.json` 同一次提交上传；Markdown / PDF / Word / LaTeX / Lean 五种格式一视同仁，在 GitHub 仓库里直接看得见、点得开。
- **正文必选**：发布的每一条论文必须至少带一份正文（`contents[]` 非空）；这是论文分享应用，没有正文的条目不得发布。读取 / 聚合他人仓库时对缺 `contents` 的历史条目宽容（该字段在读取侧仍可缺省）。
- 每份正文必须有 `path` + `size` + `sha256`；`path` 必须落在 `papers/<entry_id>/` 下，`<entry_id>` 就是条目自己的 `entry_id`。新发布不再产生 `text`（内联文本是历史写法，读取侧仍兼容：`text` 为文本类格式保留，与 `path` 二选一）。
- 文件字节不进 `papers.json` —— 签名绑定的是 `sha256`：提交时服务端校验文件字节的 sha256 与 `contents[]` 记录一致（不符 400），抓取时再按它校验，对不上就不入库。
- 历史条目可能仍指向旧附件路径 `.opp/assets/<sha256 前 16 位>/<文件名>`（目录名前 16 位与 `sha256` 一致），读取侧继续认。

interface ReviewRecord { review_id: string; paper_id: PaperId; rating?: number; comment?: string;
  created_at: Rfc3339Utc; supersedes?: string; withdraws?: string }
interface ReviewsFile { schema: 'opp.reviews/1.0.0'; id: KeyId; issued_at: Rfc3339Utc; reviews: ReviewRecord[]; sig?: Sig }

interface ClaimRecord {
  record_id: string; kind: 'claim'|'revocation'|'dispute'|'affiliation';
  paper_id?: PaperId; entry_id?: string; claimant?: { name?: string; orcid?: string; accounts?: { host: string; username: string; url?: string }[] };
  author_position?: number; claim_id?: string; evidence?: { type: string; url?: string; domain?: string }[];
  subject?: 'unauthorized_publication'|'wrong_metadata'|'duplicate'|'false_claim'|'other';
  statement?: string; target_record_id?: string;
  person?: { orcid?: string; name?: string; accounts?: { host: string; username: string }[] };
  note?: string; created_at: Rfc3339Utc;
}
interface ClaimsFile { schema: 'opp.claims/1.0.0'; id: KeyId; issued_at: Rfc3339Utc; records: ClaimRecord[]; sig?: Sig }
```

---

## 2. 规范化与签名（协议 §3.3）

| 步骤 | 规则 |
| --- | --- |
| 1 | 取出要签的对象（**去掉顶层 `sig`**，其余字段原样） |
| 2 | `canonicalize(obj)` → RFC 8785 JCS 字节（对象键按 UTF-16 码元排序、数字按 ECMAScript 最短形式、无多余空白） |
| 3 | Ed25519 签名（RFC 8032，标准形、context 为空） |
| 4 | 签名字节与公钥一律 base64url **无填充**（43 / 86 字符） |
| 5 | `sig = { alg: "Ed25519", key_id, value }` 挂回顶层 |
| 6 | `key_id = "k_" + base64url(sha256(publicKey32)).slice(0, 16)` |
| 7 | `publisher.json.id === keys[0].key_id`；`id` 一经签发不可变 |

**验签（`verifyFile(file, publisher, ctx)`）按顺序检查**：

1. `file.sig` 不存在 → `unsigned`。
2. `sig.alg !== "Ed25519"` → `invalid`（`SIG_ALG`）。
3. `sig.key_id` 不在 `publisher.keys[]` → `invalid`（`SIG_UNKNOWN_KEY`）。
4. 在 `revoked_keys[]` → `invalid`（`SIG_REVOKED`）。
5. 有效期：`key.valid_from ≤ file.issued_at ≤ key.valid_until`（`valid_until = null` 不限）→ 否则 `invalid`（`OUTSIDE_VALIDITY`）。
6. 机构身份（`kind = organization`）时：必须是 `keys[0]` 主密钥，或在 `members[]` 中有主密钥签的有效 `authorized_by`（`{key_id,name,role,valid_from,valid_until}` 的 JCS 字节被主钥签）→ 否则 `invalid`（`MEMBER_UNAUTHORIZED`）。
7. 用 `key.public_key` 对「去掉 `sig` 的 JCS 字节」验签 → 失败 `invalid`（`SIG_BAD`）。
8. 全过 → `signed`，返回所命中的 `key_id`。

补充约束（`publisher.json` 自检，不通过则整仓库文件按 `invalid` 处理并提示）：

- `schema === "opp.publisher/1.0.0"`；`id === keys[0].key_id`；`keys` 非空。
- `publisher.json` 自己的 `sig` 用 `keys[]` 内任一未撤销且在有效期内的有效密钥验签；机构身份还要满足成员授权。
- `rotations[]`：每条 `sig_old` 与 `sig_new` 都是对 `{ old_key_id, new_key_id, at }` 的 JCS 字节的合法签名，且 `old_key_id` / `new_key_id` 在 `keys[]` 中。
- `keys[]` 只增不减；`keys[0]` 是最初主密钥，不得挪位。
- `organization.verification_url` 缺省为 `https://<第一个 domains 项>/.well-known/opp.json`；内容 `{"publisher_ids": ["k_…"]}` 含本 `id` 则 `verified_org`，否则 `unverified_org`（只影响徽章）。

---

## 3. `paper_id`（协议 §3.2）

生成函数 `makePaperId(entry)` 按优先级取第一个可用：

| 优先级 | 输出 | 规范化 |
| --- | --- | --- |
| 1 | `doi:<doi>` | 去首尾空白 → 去 `https://doi.org/` 前缀 → 小写 |
| 2 | `arxiv:<id>` | 去首尾空白 → 从 `arXiv:` / `https://arxiv.org/abs/…` 等形式抽出编号 → 去版本后缀 `vN`（只去末尾的 `v` + 数字）→ 旧式编号保留斜杠（`arxiv:cs/0601001`） |
| 3 | `web:<URL>` | 去 `utm_*` 查询参数 → 去片段 `#…` → 去首尾空白；其余保持原样 |
| 4 | `opp:sha256:<hex>` | 见下 |

**兜底指纹**：`sha256(JCS({"a": [规范化作者姓氏…], "t": 规范化标题, "y": 年份}))`，十六进制小写。

- 标题规范化：Unicode NFKC → 小写 → 连续空白折成单个空格 → 去首尾空白 → 去句末标点（`.` `。` `:`，可连续）。
- 作者姓氏：`family`；缺失取 `name` 的最后一个词；同样 NFKC + 小写；按原文顺序，不排序、不去重。
- 年份：`year`，缺失取 `published_at` 的年份（取不到按 `null`，JCS 里写 `null`）。

约束：`paper_id` 一经发布不得改写；补到的 DOI 等新标识写入同条目 `versions[]`（或追加到 `identifiers`），通过别名并集关联（§8）。

---

## 4. ORCID 校验位（ISO/IEC 7064:2003 MOD 11-2）

```ts
function validateOrcid(input: string): boolean {
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(input)) return false;
  const d = input.replaceAll('-', '');
  let total = 0;
  for (let i = 0; i < 15; i++) total = (total + Number(d[i])) * 2;
  const check = (12 - (total % 11)) % 11;
  return d[15] === (check === 10 ? 'X' : String(check));
}
```

已核对样例：`0000-0001-2345-6789` 有效；`0000-0002-1825-0097` 有效；`0000-0001-2345-6780` 无效。`authors[].orcid` 与 `claimant.orcid` 出现时都必须通过校验。

---

## 5. 校验清单（协议 §8.2）

`validate*File(file, ctx)` 逐项检查，返回 `{ ok, errors: { path, code }[] }`。`ctx` 含 `issuerKeyId`、`requireSignedClaim` 等。

| # | 检查 | 失败码 |
| --- | --- | --- |
| 1 | JSON 可解析；`schema` 为 `opp.*/1.0.0` | `SCHEMA` |
| 2 | 必填字段齐全、类型正确（按协议字段表） | `FIELD_MISSING` / `FIELD_TYPE` |
| 3 | 时间为 `YYYY-MM-DDTHH:MM:SSZ` | `TIME_FORMAT` |
| 4 | `authors[]` 非空；`authors[].orcid` 校验位通过；`ror` 是 http/https URL（若有） | `AUTHOR_ORCID` / `ROR_URL` |
| 5 | `categories[]` 非空；每项 trim 后非空字符串 | `CATEGORIES` |
| 6 | `versions[]`：`stage` 合法枚举；每项至少一个 `doi`/`arxiv`/`url`；否则整条不入库 | `VERSION_STAGE` / `VERSION_IDENT` |
| 7 | `status ∈ {active, retracted, withdrawn}`；非 `active` 必须有 `status_changed_at`；`status_reason ≤ 1000` | `STATUS` |
| 8 | `reviews[].rating` 若在则 0–10 整数；`rating` 与 `comment` 至少一项（`withdraws` 除外）；`comment ≤ 4000`；`review_id` 在同一个 `id` 内唯一；`paper_id` 合规 | `RATING_RANGE` / `REVIEW_EMPTY` / `REVIEW_ID_DUP` |
| 9 | `claims`：`kind` 合法；`claim.author_position` 正整数；`dispute.subject` 合法；`affiliation` 只允许 `kind=organization` 的发布人签 | `CLAIM_KIND` / `CLAIM_POSITION` |
| 10 | 签名状态、有效期、成员授权（§2） | `SIG_*` / `OUTSIDE_VALIDITY` / `MEMBER_UNAUTHORIZED` |
| 11 | TOFU（§6） | `KEY_HISTORY_BROKEN` 等标记，不阻断入库但高亮 |
| 12 | `unsigned` 的 `claim` 不评 `verified`；`unsigned` 条目的 `versions[]` 不引入别名 | 见 §8、§9 |

校验失败的**文件**整份拒绝并记错误（`invalid`）；校验失败的**条目**拒绝该条目，不影响同文件其它条目；必填字段型失败一律整条不入库。

---

## 6. 密钥钉住 TOFU（协议 §3.5）

本地每仓库一条 `identity_pins` 记录：`{ repo_url, pinned_id, known_keys: string[], pinned_at }`。

```
first = 首次见到该 repo_url
if first:
    pinned_id = publisher.id; known_keys = [publisher.keys[].key_id]; pinned_at = now
else:
    if publisher.id != pinned_id: flag(identity_changed)
    newKeys = publisher.keys[].key_id - known_keys
    removed  = known_keys - publisher.keys[].key_id
    for k in newKeys:
        if k in rotations(有效双签) → key_rotated, add known_keys
        else if k in members(有效授权)  → key_added_member, add known_keys
        else → key_history_broken
    if removed non-empty → key_history_broken
    roll back? no: 保留旧钉住并标 key_history_broken（界面高亮）
```

- `identity_changed` 时：新身份的历史单独存，界面显示「发布人身份已更换」，用户确认前不把新身份当作原发布人（旧身份的条目继续归属旧身份）。
- `key_history_broken` 不删除任何数据，只标记。
- 这些判定都按仓库（`repo_url` 规范化后）记录，每个聚合器本地各记各的。

---

## 7. 锚定与时间（协议 §8.3、§9）

```
F = first_seen(e.entry_id)          本地 append-only 记录（不可改）
G = introducing_commit_committer_date(e)   见下
anchor_new = min(D, G, F)
anchor(e)  = min(anchor_new, anchor_prev(e))         # 只降不升
anchor(p)  = min(anchor(e) : e ∈ 实体及其别名集合)
```

**求 `G`（`getEntryCommitTime`）**：

1. 对该仓库的 `.opp/papers.json` 与 `.opp/papers.d/*.json` 路径取提交历史（新 → 旧，只沿 history 的第一父链不够：用全部提交遍历，按 commit 时间从早到晚）。
2. 在每个提交里取该路径的 blob 内容，解析后是否含该 `entry_id`；**最早含它的提交**的 committer date 即 `G`。
3. 缓存 `(repo_url, commit_sha, entry_id)`；只对新提交做增量。浅克隆或取不到历史时 `G = F`（协议 §8.3）。
4. `git_commit_is_ancestor(prev_head, head)` 为假时：`history_rewritten`，本次 `G` 不可信，改用 `anchor_prev`。

**异常标记**（在每次拉取后按以下条件设置）：

| 标记 | 条件 |
| --- | --- |
| `forward_dated` | `D > min(G, F) + 24h` |
| `declared_before_history` | `D + 24h < min(G, F)` |
| `date_unverified` | 首次观测该条目且 `min(G, F) ≤ D ≤ min(G, F) + 24h` |
| `time_revised` | 同一 `entry_id` 的 `D` 与上一快照不同（记录旧值 → 新值） |
| `history_rewritten` | 上次 HEAD 不是本次 HEAD 的祖先 |
| `batch_time_revision` | 单次拉取中改 `published_at` 的条目 ≥ 5 或 ≥ 该仓库条目数 50% |

- `time_revised` 与 `batch_time_revision` 是事件，存 `time_events` 表并在论文详情展示历史。
- `anchor` 一旦写下永远只降不升；**删掉条目后换新 `entry_id` 重加也不重置**（协议 §8.5：永久保留全部曾观测条目的 anchor）。

---

## 8. 别名并集（协议 §10.3）

```
输入: 全部 signed 条目的 identifiers 与 versions[]

for each entry e:
    ids = normalize(entries: e.identifiers.{doi→doi:<>, arxiv→arxiv:<>, url→web:<>})
        ∪ normalize(e.versions[].{doi, arxiv, url})
    union(e.paper_id, ids...)      // 同一 entry 内出现的一切标识等价
    bridgeSources[e.paper_id].add({ repo, entry_id, publisher_id, is_verified_author })

components = union-find 的连通分量
for C in components:
    doiCount   = distinct(C where startswith 'doi:')
    arxivCount = distinct(C where startswith 'arxiv:')
    if doiCount > 1 or arxivCount > 1:
        alias_conflict → 撤销 C 的合并（每个 paper_id 仍是各自实体），列冲突来源
    else if C.size > 1 and no bridge source in C is verified author:
        alias_unverified（仍合并，界面提示）
```

- 只看 `signed` 条目；`unsigned` 条目的 `versions[]` 不引入别名。
- `is_verified_author`：该桥接条目的 `publisher.id` 等于该论文某条 `verified` claim 的签发 `id`。
- 产物：`aliasSet(p)`（`paper_id` 集合）、实体 `anchor(p)`（集合内所有条目 anchor 的最小值）。
- 没有 `versions[]` 的条目：别名集合就是 `{paper_id}`。

---

## 9. 认领评级（协议 §7.3）

对每条 `claim`（`kind = "claim"` 且未被 `revocation` 撤销）计算：

| 等级 | 条件 |
| --- | --- |
| `verified` | 所在文件 `signed`；`evidence` 至少一条可外部核对（`orcid_record` 的 URL 指向 `orcid.org/<orcid>` 并含该 `record_id` 或本仓库 URL，或 `account_file` 的 URL 在 GitHub/GitLab/Gitea 账号下含 `record_id`，或 `email_domain` 与 `authors[].affiliation` 的域名一致且域名可验证）；且 `claimant` 与 `authors[author_position - 1]` 对得上：ORCID 相等，或 `claimant.accounts` 里至少一项 `host + username` 等于该位置 `identities[]` 的一项 |
| `claim_mismatch` | 有签名、有证据，但认领人对不上（含 `author_position` 越界：`1 ≤ author_position ≤ authors.length` 检查失败） |
| `self_asserted` | 有签名，但无可核对的外部证据 |
| `unsigned_claim` | 文件 `unsigned`（即使有证据也不得评为 `verified`） |
| `conflict` | 同一 `(paper_id, author_position)` 被两个不同身份键认领（两方都标） |
| `revoked` | 被同 `id` 的 `revocation`（`claim_id = record_id`）撤销 |

- 作者身份键（用于作者页与作者亲和）：`orcid` 优先；否则 `verified` claim 的 `claimant.accounts[0]` 的 `host:username`。
- 证据抓取（若做）只做一次并缓存结果；抓取失败时证据仍展示为链接，等级按上面「有可核对证据」形式条件判定，不做「证据不成立」的新等级。
- 展示优先级：`verified` → 声明作者 → 有争议。

---

## 10. 评分归并（协议 §6.5、§11.1）

输入：某评分者 `id` 的所有 `reviews`（可能来自多个仓库） + 论文实体 `p` 的 `aliasSet(p)`。

```
1. 过滤: review.paper_id ∈ aliasSet(p) 且去除无 rating 且无 comment 的记录
2. 按 (id, review_id) 去重（同一 id 同一 review_id 只取一份）
3. excluded = { r.id : 存在同 id 的记录指向 r.id 的 supersedes 或 withdraws }
   active = reviews - excluded
   ratingRecord = active 中带 rating 的、created_at 最大的那条（同 time 取 review_id 字典序）
   commentRecord = active 中带 comment 的、created_at 最大的那条
   withdrawsTerminal = 存在 active 的 withdraws 指向最近一条评分 → 该评分者对该实体当前无评分
4. 同一评分者在多个 alias 成员 id 都有评分时，只留 created_at 最新的一条（同一套 active 规则）
```

- `withdraws` 记录本身不带 `rating` / `comment`。有效评分一旦被撤回，不再参与 π；评论残留不影响评分。
- comment-only 不产生评分记录（不进 σ、π），只进评论展示。
- 评分按 `(id, review_id)` 去重；评分者按 `reviews.json.id` 计；同一评分者多个仓库的订阅权重取最大 `ω`。

---

## 11. 作者亲和 `A_U`（协议 §11.3）

```
作者键 a(p) = 已 verified 作者的 ORCID（优先）或 verified claim 的 accounts[0] 的 host:username
（未认证的声明作者不进计算）

对作者键 a:
  μ_U(a) = U 给 a 的已评论文（不含当前 p）的评分均值  0–10
  n_U(a) = 评分条数
  d = (μ − 5) / 5
  c = n / (n + 2)
  A_U(a) = tanh(2 · d · c)

A_U(p) = mean(A_U(a) over a(p))，没有作者键时为 0
```

- 计算用的评分 = U 的 `my_ratings` 里已生效的整数评分（含通过作者其他论文）。
- 打分数值样例（可做单元测试）：
  - μ = 8、n = 3：d = 0.6、c = 0.6、`tanh(0.72) = 0.616909` → 未评时 σ = 0.5 + 0.5×0.616909 = **0.808455**。
  - μ = 3、n = 2：d = −0.4、c = 0.5、`tanh(−0.4) = −0.379949` → σ = **0.310026**。

---

## 12. 排序（协议 §11）

```
S_U(p) = α·σ_U(p) + β·π_U(p) + γ·τ_U(p)
默认 α=0.60, β=0.25, γ=0.15；约束：α ≥ β+γ，α+β+γ = 1

σ_U(p) = r_U(p)/10                        （U 评过 p）
       = 0.5 + 0.5·A_U(p)                 （否则）

π_U(p) = [ Σ_j ω_j·s_j(p) + m·5 ] / [ Σ_j ω_j + m ] / 10     m=2

τ_U(p) = 2 ^ ( −Δ天 / T½ )     Δ天 = (now − anchor(p)) / 86400s   T½=90
```

- `j` 只取「U 订阅了 `reviews` 面且对 `p` 有有效评分」的评分者（不含 U 自己）；`ω_j` 默认 1，范围 0–2，同一 `j` 多个订阅取最大。
- 排序：全库单一列表，只按评分与发布时间——`S` 降序 → `anchor(p)` 更晚在前 → `paper_id` 字典序升序（确定）。分类不参与排序、不分组；`unlisted` 只作提示。
- 另设视图：`time_desc`（按 anchor 降序）、`time_asc`（按 anchor 升序，`declared_before_history` 条目用 `F` 定位）、`custom`（用户自定义权重，须满足约束）。
- 过滤：默认只列 `active` 实体；全部来源非 `active` 或 `entry_removed` 的实体不出现在流里（可开关显示）。
- 性能：1000 篇以内重排 < 50 ms；`τ` 依赖 `now`，重算间隔 60 秒或按用户操作触发即可。

**数值测试向量**：

| 向量 | 输入 | 期望 |
| --- | --- | --- |
| 向量 1 | U 自评 8；订阅者 3 人给 7/8/6（ω=1）；刚发布（τ=1） | σ=0.8，π=0.62，S=0.785 |
| 向量 2 | 接向量 1，90 天后 | τ=0.5，S=0.71 |
| 向量 3 | 只有一位订阅者 ω=2 打 10 | π=0.75 |
| 向量 4 | 两位订阅者 ω=1 打 9、8 | π=0.675 |
| 向量 5 | τ：30 天 | 0.793701 |
| 向量 6 | τ：180 天 | 0.25 |
| 向量 7 | τ：365 天 | 0.060139 |
| 向量 8 | 作者亲和：μ=8、n=3（未评该篇） | σ=0.808455 |
| 向量 9 | 作者亲和：μ=3、n=2 | σ=0.310026 |
| 向量 10 | 无任何评分、无订阅 | σ=π=0.5，S=0.5×0.85+0.15τ（等价于按 anchor 新→旧） |

**`paper_id` 指纹向量**：`{"a":["zhang"],"t":"a study of open paper aggregation","y":2026}` 的 JCS 字节 SHA-256 = `2fa2426cc68458ab9f5cf28c00de4571ae62bf91e2bcb6f0855264e1b63213d9`（即 `opp:sha256:2fa2426c…`）。

---

## 13. 本地屏蔽与过滤（协议 §8.7）

```ts
applyBlocks(items, blocks):   // 在查询输出前统一过滤，不改库
  blocks 五类: publisher(id) / repo(repo_url) / author(orcid|host:username) / rater(reviews.id) / paper(paper_id 或别名集合)
  隐藏条目/论文/评分/评论；被屏蔽对象在搜索里仍可找到并带「已屏蔽」标记
```

- 屏蔽只影响本机展示与 π 计算（被屏蔽评分者的评分不进 π），**不改**任何数据、不上传、不影响他人。

## 14. 导出 API 一览

| 函数 | 输入 | 输出 |
| --- | --- | --- |
| `deriveKeyId` / `validateOrcid` / `makePaperId` | 公钥 / ORCID 字符串 / 条目 | 对应标识 |
| `signFile` / `verifyFile` / `verifyPublisher` | 文件对象 / 发布人 / 密钥 | 签名、签名状态 |
| `claimClass` / `resolveClaims` | claims + entries | 每作者位状态 |
| `anchorUpdate` / `entryCommitTime` | 旧 anchor / 新观测 | 新 anchor、事件 |
| `buildAliasSets` | 条目列表 | 别名集合 + 冲突 + 未验证 |
| `resolveEffectiveRating` / `pi` / `sigma` / `tau` / `score` | 输入上下文 | 数值 |
| `sortEntities` | 实体 + 参数 | 有序列表 |
| `validatePapersFile` / `validateReviewsFile` / `validateClaimsFile` | 文件 + 上下文 | 校验结果 |
