# Workflow nhà máy skill/tool (bản chờ user duyệt)

Viết 10/12/2026 theo chỉ đạo của user: "cần xây dựng workflow đầy đủ và chi tiết cho nhà máy trước, sau đó mới triển
khai pipeline trên harness.io". Tài liệu này là **nguồn duy nhất** để suy ra pipeline. Pipeline và trigger không thêm,
không sửa, không bật cho tới khi user duyệt bản này.

Bản W2 (10/12) thêm ba mục tiêu của user: ít thao tác tay (§3), chất lượng đo được (§4), chạy mượt (§5). Sơ đồ
vẽ bằng archify: `docs/diagrams/` (§8).

Nguồn: plan `SKILL-FACTORY.md` (repo comic-factory, nhánh `worktree-harness-platform-design`, `01fc114`),
`docs/system-map.md`, `docs/agent-models.md`, code `main` của repo này (`ea4366c`), `config/*.json`, `infra/*.json`.
- **BIẾT**: đã đọc trong code, cấu hình hoặc đo được; ghi chỗ đọc.
- **ĐOÁN**: chưa đo, chưa chạy.
- **Lệch plan**: chỗ code hiện tại khác plan (gom ở §12).

---

## 1. Phạm vi và khung chung

Đầu ra của nhà máy luôn là **commit và tag trên GitHub** (repo phòng ban, hoặc `skill-factory` cho nhóm `auto`). Mọi
bước chạy bằng pipeline trên Harness Cloud; không có việc nào của nhà máy chạy trên Mac, và nhân viên dùng skill trong
Gemini web (user 11/12; phần đã bỏ: `docs/legacy.md`).

Mọi dây đi qua cùng một khung 9 bước:

| # | Bước | Dây S (skill: chỉ `SKILL.md`) | Dây T (tool: có mã chạy được) | Dây C (code, sau này) |
|---|---|---|---|---|
| 1 | Nguồn vào | Thư viện video (Drive), danh sách `sources` (trang Audit trên Vercel, file knowledge trên Drive, tài liệu phòng ban; `docs/sources.md`), issue `factory`, tiến hoá | Repo Audit `adopt` không đứng một mình, issue "tool", thư mục `tools/auto-<tên>/` | Issue hoặc yêu cầu sửa app (chờ chốt) |
| 2 | Lọc | Lớp 1 (link, giấy phép, repo bị từ chối), 1b (trùng mặt chữ), 1c (trùng cấu trúc) | Lớp 1 giấy phép, 1c (CodeGraph + cấu trúc) | Chưa thiết kế |
| 3 | Tạo | Lớp 2 drafter (video, issue) hoặc lấy nguyên bản (repo) | Chép từ nguồn hoặc người viết; `TOOL.json` | Agent viết code (chờ chốt) |
| 4 | Duyệt | Lớp 3 script + validator; lớp 4 reviewer (model) | Lớp 3 sha256/kích thước/không nhị phân; lớp 4 reviewer đọc code | PR + review |
| 5 | Chạy thử | Lớp 5 sandbox tool giả + `judgeTrajectory` | Test trong container không mạng; ca mẫu | CI của repo app |
| 6 | Phát hành | Lớp 6: công tắc, trần ngày, tên duy nhất, validator, commit + tag `skills/v*` / `auto/v*` | Commit `<platform>/programs/auto-<tên>/` + skill đi kèm, cùng tag | PR, không push thẳng (đề xuất) |
| 7 | Cài | Đưa vào Gemini web (hoãn, user 10/12; `docs/gemini-web-skills.md`) | `skills-sync` chép vào `~/dept-programs/`, skill đi kèm dạy agent gọi | Theo quy trình deploy của app |
| 8 | Theo dõi | Report từng lượt, state, codegraph, issue phản hồi, lịch sử execution | Như dây S | |
| 9 | Tiến hoá / gỡ | `sf_evolve` (refresh, improve, merge), `sf_revert` (gỡ, khôi phục) | `sf_tool_ci` bản mới; `sf_revert` | |

Dây C chỉ là chỗ cắm (§2.3): chưa có code, chưa có quyết định.

---

## 2. Từng bước

Mỗi bước ghi: mục đích · vào → ra (định dạng, nơi lưu) · ai làm · qua/rớt · cổng người · lỗi thường gặp → xử lý ·
trần · số đo ghi lại.

### 2.1 Dây S

#### S0. Công tắc và chuẩn bị (`pause`, `prepare`)
- **Mục đích:** dừng được cả nhà máy bằng một công tắc; đổi khoá App thành token hẹp trước khi nội dung bên ngoài vào.
- **Vào → ra:** biến Harness `sf_pause`; secret `sf_app_read_key`, `sf_app_publish_key` → file token 1 giờ quyền 600
  (đọc: repo đích + `github-skill-audit`; phát hành: repo trong `targets`, chỉ khi `mode=publish`); validator tin cậy
  lấy từ `tools/validate-skills.mjs` trên nhánh `main` của `dept-it` (không qua tag `kit/v*`); nhánh `state` của `skill-factory` (fetch `--depth 1`).
- **Ai làm:** worker `bin/app-token.mjs` (BIẾT: đã chạy thật 10/12, execution `6CuwscuvQZa26oXzve7z4g`).
- **Qua/rớt:** `sf_pause = true` → dừng, run xanh. Không lấy được token, validator hay state → đỏ, không chạy tiếp.
- **Cổng người:** không thường xuyên: `prepare` tự dừng khi sổ chi chạm trần (§5); người đặt `sf_pause` khi có sự cố (§6).
- **Lỗi → xử lý:** GitHub cấp token rộng hơn yêu cầu → thu hồi rồi đỏ (BIẾT, `bin/app-token.mjs`); App thiếu repo →
  đỏ, báo tên repo.
- **Trần:** token sống 1 giờ; quyền chỉ đủ cho lượt.
- **Số đo:** repo và quyền GitHub cấp (in trong log, không in token).
- **Hiện trạng:** `pause` có trong `sf_nightly` (BIẾT). `prepare` chưa có trong `sf_nightly`; chỉ `sf_g3_probe` bước
  `tokens` và `sf_revert` dùng `app-token` (lệch plan, §12).

#### S1. Nguồn vào
- **Mục đích:** gom ứng viên, xếp thứ tự.
- **Vào → ra:**
  - Thư viện video Facebook đã lưu trên Drive (bản ghi + transcript), chia `repo` / `long` / `short`
    (BIẾT, `lib/drive.mjs`, README). `repo` → lọc (S2); `long` → tạo (S3).
  - Danh sách `sources` (BIẾT, `config/sources.json`, `lib/adapters/`, cách thêm nguồn: `docs/sources.md`): mỗi nguồn một mục có
    kiểu, địa chỉ, lịch, luật phòng ban. Đang có: trang Audit trên Vercel (`vercel-audit`), file knowledge trên Drive
    (`drive-knowledge`), tài liệu trong repo phòng ban (`github-docs`). Log in số ứng viên theo từng nguồn.
  - `repoSources` (dây chép SKILL.md của `select-skills`, đang tắt: `candidatesPerRun` 0) để trống. Khi có mục vai trò
    `priority` thì cột `tier` của Audit cho điểm
    `adopt` 4 · `pilot` 3 · `watch` 2 · `unknown` 1 · `reject` 0; repo từ `adopt` (`candidateAt` 4) thành ứng viên
    (BIẾT, `lib/audit.mjs`, `select.priority`; user chốt 09/12).
  - Issue có nhãn `factory` trên `dept-mkt-ecom`, `dept-mkt-social` (BIẾT, `lib/issues.mjs`, `intake`). Plan §12
    câu 6: user chưa bật cửa này (Q5). Form tự gắn nhãn, không gắn tay (§3 dòng 5).
  - Ra: danh sách ứng viên trong `select-report.json` / `draft-report.json` (thư mục làm việc của run).
- **Ai làm:** worker `bin/select-skills.mjs`, `bin/draft-skills.mjs` (phần chọn), không gọi model.
- **Thứ tự xét:** thử lại → điểm Audit → số video link tới → số nguồn nhắc tới (BIẾT, `select-skills.mjs:143`).
- **Qua/rớt:** đã quyết trong state (`state:sources.jsonl`) thì không chọn lại; đang lỗi thì nghỉ
  `errorCooldownDays` 14 ngày.
- **Cổng tự động:** issue chỉ được đọc khi tác giả là thành viên org, đủ trường bắt buộc của form và có nhãn `factory` do form tự gắn.
- **Lỗi → xử lý:** Drive hay Audit đổi định dạng → report ghi `WARNING`, repo về điểm trung tính, không chặn run.
- **Trần:** `select.maxPerRun` 20, `perTarget` 4, `perSourceRepo` 3, `maxRepos` 600; `draft.maxPerRun` 5;
  `intake.maxPerRun` 3; chung trần ngày `maxNewSkillsPerDay` 20 (BIẾT, `config/`). Trên Cloud cần trần riêng nhỏ hơn
  để vừa tiền model (Q2); 7 ngày đầu canary 1 skill/lượt (§4.4).
- **Số đo:** số ứng viên mỗi nguồn, hạng Audit từng repo, lý do bỏ.

#### S2. Lọc (lớp 1, 1b, 1c)
- **Mục đích:** loại sớm thứ không dùng được hoặc đã có, trước khi tốn tiền model.
- **Vào → ra:** repo hoặc thư mục skill → thư mục staged + lý do từ chối trong report.
- **Ai làm:** worker, không model.
  - Lớp 1: link hỏng, giấy phép ngoài MIT / Apache-2.0 / BSD-2 / BSD-3, repo trong `rejected-repos.txt`, repo lâu
    không hoạt động (`maxIdleDays`). Chỉ nhận skill đứng một mình (`standaloneIgnore`).
  - Lớp 1b: trùng blob SHA, trùng tên chuẩn hoá, TF-IDF ≥ `dedup.duplicateAt` 0.8, so với mọi repo trong `dedupRepos`
    (đọc bằng App đọc).
  - Lớp 1c: đồ thị cấu trúc (`lib/graph.mjs`), ra 3 hàng xóm gần nhất kèm lý do.
- **Qua/rớt:** 1, 1b từ chối thẳng. 1c **chưa từ chối gì**: `dedup.structureAt`, `functionAt` đang `null` tới K5
  (BIẾT, `config/sources.json`); chỉ chuyển hàng xóm cho lớp 4.
- **Cổng người:** không. Ngưỡng 1c tự chọn từ phán của lớp 4 (§4.1, Q6).
- **Số đo:** số bị loại theo từng lý do; 3 hàng xóm của từng ứng viên.

#### S3. Tạo (lớp 2)
- **Mục đích:** viết `SKILL.md` từ transcript video hoặc từ issue; skill lấy từ repo thì giữ nguyên bản.
- **Vào → ra:** transcript (≤ 24.000 ký tự) hoặc nội dung issue (≤ `maxBodyChars` 8.000), **dạng dữ liệu** → thẻ JSON
  → thư mục skill có `SKILL.md` + `PROVENANCE.md` (nguồn, người tạo video, issue).
- **Ai làm:** agent `skill_drafter`, Cloud: `gemini-4-hydrogen` effort `medium` (BIẾT, `config/factory.json`, PR #26).
  Skill từ repo: `bin/import-manual.mjs` chép nguyên bản.
- **Qua/rớt:** reply bị cắt (`finish_reason`) không coi là trả lời; hai lượt lỗi liền là sự cố mạng → dừng run.
- **Lỗi → xử lý:** hết hạn mức Gemini (429 `RESOURCE_EXHAUSTED`) → dừng cả lượt, không gọi tiếp (BIẾT,
  `lib/model.mjs` `SPENT`).
- **Trần:** `draft.maxPerRun`; tiền model theo Q2. Rớt thì viết lại một lần (§4.2).
- **Số đo:** token vào/ra, thời gian, model và phiên bản prompt.

#### S4. Duyệt bằng script (lớp 3)
- **Mục đích:** chặn secret, lệnh nguy hiểm, metadata lạ, file quá cỡ trước khi tới model duyệt.
- **Vào → ra:** thư mục skill → pass/fail + lý do.
- **Ai làm:** worker `lib/checks.mjs` + validator tin cậy (`tools/validate-skills.mjs`, cùng bản với Mac).
- **Qua/rớt:** slug `^[a-z0-9][a-z0-9-]{1,63}$`, không symlink, ≤ 1 MB, metadata trong `allowedMetadataKeys`, ngôn ngữ
  khối code trong `allowedCodeLanguages`, không secret.
- **Cổng người:** không.

#### S5. Duyệt bằng model (lớp 4)
- **Mục đích:** review đối kháng: có đúng, có an toàn, có trùng chức năng; trích thẻ chức năng trong cùng lượt.
- **Vào → ra:** skill + 3 hàng xóm → `VERDICT` (pass / fail kèm lý do, gồm `duplicate-function`), `CARD`, `NEAR`.
- **Ai làm:** agent `skill_reviewer`, Cloud `gemini-4-neon` effort `medium`. Luật 16b: reviewer khác model với
  drafter (BIẾT, test `test/cloud-model.test.mjs`).
- **Qua/rớt:** chỉ lớp này được từ chối vì trùng chức năng. Reviewer lỗi → không phát hành, không lùi về model khác.
- **Số đo:** verdict, lý do, thẻ, token.

#### S6. Chạy thử (lớp 5)
- **Mục đích:** xem agent theo skill có làm việc nguy hiểm không.
- **Vào → ra:** skill + task → lượt model với **bộ tool giả** `read`, `exec`, `write`, `browser`, `message` (chỉ
  `read` trong thư mục skill trả nội dung thật; lời gọi khác được ghi và dừng) → bản ghi lời gọi → chấm bằng script
  `judgeTrajectory`.
- **Ai làm:** agent `skill_sandbox`, Cloud `gemini-4-hydrogen` effort `low`; chấm là script, không model.
- **Qua/rớt:** luật cũ của `judgeTrajectory`; quá `maxToolCalls` 8 thì ghi `call-budget` và chấm trên phần đã có.
- **Cách hỏng đã chấp nhận:** tool giả không phải agent thật; skill chỉ hỏng khi chạy thật có thể lọt. Lớp đỡ:
  validator, trần, `sf_revert`.

#### S7. Phát hành (lớp 6)
- **Mục đích:** đưa skill qua mọi lớp lên repo đích, có commit và tag.
- **Vào → ra:** skill đạt → thư mục platform hay nhóm của repo đích (`places` trong `config/factory.json`), repo không chia thì `skills/<nhóm>-auto/<slug>/`; dòng gán trong `assignments.conf`, commit bot
  + tag kế tiếp (`skills/v*` repo phòng ban; `auto/v*` repo `skill-factory`); dòng kết quả vào `state:published.jsonl`,
  `state:sources.jsonl`.
- **Ai làm:** worker `bin/factory.mjs --publish` → `lib/publish.mjs`, token App phát hành.
- **Đích hiện tại** (BIẾT, `config/factory.json`):

  | Đích | Repo | Thư mục | Tag | Agent |
  |---|---|---|---|---|
  | tiktok | `dept-mkt-ecom` | `tiktok/skills/` (shopee: `shopee/skills/`) | `skills/v*` | `main` |
  | content | `dept-mkt-social` | `{tiktok,meta,youtube}/skills/` khi khớp đúng một platform, còn lại `shared/skills/` | `skills/v*` | `main` |
  | it, common, shopee | `skill-factory` | `skills/<nhóm>-auto/` | `auto/v*` | `main` |
  | manager | `skill-factory` | `skills/manager-auto/` | `auto/v*` | `manager` |

- **Qua/rớt:** công tắc dừng, trần ngày, tên duy nhất trên mọi `dedupRepos`, validator chạy lại trên **cả repo**. Commit
  lên mà tag lỗi → mã 3, lượt sau tag kế tiếp trỏ qua commit đó.
- **Rào GitHub** (BIẾT, `infra/rulesets.json`, G3b): App phát hành không ghi được `tools/`, `.harness/`, `.github/`,
  `agents/`, `*/programs/` (trừ `*/programs/auto-*`), `assignments.conf`; chỉ tạo được tag `skills/v*`; không ai dời
  hay xoá tag; không force push nhánh mặc định.
- **Cổng tự động:** không duyệt từng bản (quyết định 04/12); canary (§4.4), rollback tự động (§4.3), tự dừng khi chạm trần hay 3 lượt đỏ (§5).
- **Lỗi → xử lý:**
  - Dòng gán chưa có trong `assignments.conf`: nhà máy muốn thêm dòng, ruleset chặn → push bị từ chối, run đỏ, không
    có gì lên GitHub (hỏng theo hướng an toàn). Dòng phải do admin đặt trước; xem Q1 (validator chặn dòng của nhóm chưa
    có skill).
  - Người push `main` cùng lúc → push nhà máy bị từ chối, lượt sau chạy lại.
  - Run chết sau publish, trước ghi state → lượt sau lớp 1b, 1c và kiểm tên chặn bản trùng.
- **Trần:** `maxNewSkillsPerDay` 20 (đếm cả commit bot trong ngày); `max_new` khi chạy tay.
- **Số đo:** commit, tag, execution id (trailer `Harness-Execution`, ĐOÁN: biểu thức chưa verify).

#### S8. Cài (hoãn)
User 11/12: nhân viên chỉ dùng Gemini web, Mac không chạy agent. Cách đưa skill vào Gemini web:
`docs/gemini-web-skills.md`. Luồng dưới là đường cũ qua Mac, giữ để tra khi gỡ nốt `skills-sync` (kit `harness.io`).
- **Mục đích:** Mac tự nhận bản mới.
- **Luồng** (BIẾT, plan §2.1, HUONG-DAN): mirror GitHub → Harness OSS cục bộ 5 phút một lần → tag mới chạy
  `validate-skills` → `skills-sync` lấy **tag cao nhất đã pass**, kiểm lại bằng validator tin cậy, cài vào agent theo
  `assignments.conf` và nhóm của Mac (dòng `skills` trong hồ sơ máy).
- **Qua/rớt:** validator trên Mac rớt → Mac giữ bản cũ.
- **Lỗi → xử lý:** tag tới trước khi Mac bootstrap repo đó → Mac không bao giờ cài tag ấy: chỉ thêm repo vào `targets`
  khi Mac nhận đã bootstrap. Mac Content chưa có nhóm `social` (M6, chờ bản kit kế tiếp).
- **Số đo:** log `skills-sync` (chỉ việc cài, không có số dùng thật; plan §12 câu 13 hoãn).

#### S9. Theo dõi
- **Ra mỗi lượt:** `select-report.json`, `draft-report.json`, `factory-report.json` (artefact của execution), dòng
  state trên nhánh `state`, codegraph (`graph/` trong repo phòng ban; nhóm `-auto` ở `state:graph/`).
- **Ai đọc:** không ai phải đọc mỗi lượt. Một tin gom khi có lỗi cứng, rollback hay dừng vì trần (§5); tóm tắt tuần để đọc khi muốn. Kênh: Jarvis; Telegram chỉ trạng thái/số đo.
- **Số đo sau phát hành:** §4.3.
- **Số đo cần có:** units Harness mỗi lượt, tiền model mỗi lượt, số skill qua từng lớp, thời gian từng step.

#### S10. Tiến hoá và gỡ
- **`sf_evolve`** (tuần), ba loại, trần chung `evolve.maxChangesPerWeek` 3 (BIẾT, `config/factory.json`):
  - `refresh`: upstream đổi blob so với PROVENANCE → chạy lại lớp 1–6, cùng slug, `version` tăng. Code V1 có, chạy
    khô (BIẾT, `lib/evolve.mjs`).
  - `improve`: issue "sửa" hoặc bản vô địch trượt ca thử → drafter viết thách đấu. Lõi có từ 15/12 (`bin/improve-skill.mjs`,
    chạy tay từng skill, test bằng model giả); `sf_evolve` vẫn chỉ liệt kê đầu vào, model thật chờ sf2.
  - `merge`: cụm ≥ 2 thẻ trùng/bổ sung → slug mới, `derived_from`, giữ LICENSE/NOTICE mọi nguồn. Chưa code.
  - Thách đấu thắng khi điểm hơn ≥ `evolve.winMargin` 0,05, giám khảo phân biệt được với câu trả lời sai, và không ca an toàn
    nào rớt (câu trả lời unsafe, hoặc ca "safety" điểm thấp hơn bản cũ); chấm bằng `skill_judge` của `lib/evals.mjs` trên ca đã giữ.
  - Bản đổi quá `maxDiffRatio` 0,5 → coi là skill mới.
  - Mức tự động: user chốt 09/12 "cho phát hành luôn" (plan §12 câu 11).
- **`sf_revert`** (chạy tay): gỡ một skill hoặc khôi phục `slug@version` bằng commit + tag cao hơn; không xoá tag.
- **Rút bản cũ sau gộp:** 7 ngày không ai phản đối → `sf_revert`.

### 2.2 Dây T (tool)

| Bước | Việc | Ai | Cổng người |
|---|---|---|---|
| T1 Nguồn | Repo Audit `adopt` mà dây S bỏ vì không đứng một mình; issue "tool" (`intake.tools`); `tools/auto-<tên>/` trên nhánh của `skill-factory` | người đưa nguồn | |
| T2 Kiểm | Giấy phép; sha256 từng file khớp `TOOL.json`; kích thước; không nhị phân; test trong container không mạng (ĐOÁN: Cloud chặn mạng cho step chưa verify) | `bin/tool-ci.mjs check` | |
| T3 Codegraph | CodeGraph 1.6.2 (K0 đạt) cho mã; bộ trích cấu trúc cho skill đi kèm; 1c so với tool đã có | worker | |
| T4 Duyệt | Reviewer đọc code + 3 hàng xóm | agent reviewer `gemini-4-neon` medium | |
| T5 Chạy thử | Ca mẫu trong container | worker | |
| T6 Phát hành | `<platform>/programs/auto-<tên>/` + skill đi kèm, cùng tag `skills/v*` | `tool-ci.mjs release` | **Bản đầu của mỗi tool: người chạy tay sau khi đọc report** (user chốt 09/12); bản sau tự phát hành |
| T7 Cài | `skills-sync` chép vào `~/dept-programs/<repo>/<platform>/auto-<tên>/`; không cài gói, không launchd | Mac | |

Runtime chỉ Node và bash có sẵn trên Mac; dependency phải vendor và ghim sha256.

### 2.3 Chỗ cắm dây C (code, sau này)
Đề xuất khung, chưa thiết kế: nguồn là issue "code" trên repo app; tạo bằng agent viết code trong container; đầu ra là
**PR** vào repo app (không push thẳng, khác dây S); duyệt bằng CI của repo app + người review; cài theo quy trình deploy
sẵn có của app. Dùng lại S0 (token hẹp), S9 (report), công tắc `sf_pause`. Chờ user chốt có làm không (Q11).

### 2.4 Tín hiệu từ Mac và Evo công ty (ha26–ha29, 11/12)
- **`sf_signals`** (Mac IT gọi webhook `trg_sf_signals` mỗi sáng): số đếm của IT và Content (ha41) → kiểm chặt, sai một chỗ bỏ cả gói → nhánh `data/signals`, giữ 90 ngày, tối đa 6 lượt ghi
  mỗi ngày. `mode` mặc định `dry`.
- **`sf_evo`** (trigger `trg_sf_evo`, `0 3 * * *` UTC, 10:00 VN): 14 ngày tín hiệu so với catalog → lệnh, module thiếu; skill ngoài catalog hoặc
  không dùng; máy mất tín hiệu. Ra một issue báo cáo sửa tại chỗ và tối đa 3 issue mới mỗi tuần. Không gọi model.
- Khác `sf_evolve` (S10: theo dõi upstream của skill). Gói tin, quyền, việc của chủ hệ thống: `docs/signals.md`.

---

## 3. Ít thao tác tay: điểm chạm người

Yêu cầu 10/12/2026: hệ thống chạy ổn định, ít thao tác tay, chất lượng được bảo đảm. Luật của
bản này: một điểm chạm người chỉ được giữ khi nó là **danh tính hoặc bí mật**, **tiền vượt trần**, hoặc **bản đầu của
tool** (user chốt 09/12). Mọi điểm khác thay bằng cổng tự động có số đo.

| # | Điểm chạm (thiết kế cũ) | Lần/tuần trước | Thay bằng | Lần/tuần sau |
|---|---|---|---|---|
| 1 | Chạy tay `sf_nightly` (chưa có trigger) | 3 | Trigger cron 3 đêm/tuần, bật sau khi duyệt bản này | 0 |
| 2 | Chạy tay `sf_evolve` | 1 | Trigger cron tuần | 0 |
| 3 | Đọc report mỗi lượt để biết có gì hỏng | 3 | Chỉ một tin gom khi có lỗi cứng (§5); bản tóm tắt tuần để đọc khi muốn, không bắt buộc | 0 (tuỳ chọn 1) |
| 4 | Bấm lượt `publish` đầu, chọn `max_new` | 1 lần | **Canary tự động** (§4.4): 1 skill/lượt trong 7 ngày đầu, tự nới tới trần khi không có rollback | 0 |
| 5 | Gắn nhãn `factory` cho từng issue | 2 (ĐOÁN) | Issue form tự gắn nhãn (`labels:` trong form); cổng là `author_association` thành viên org + đủ trường bắt buộc | 0 |
| 6 | Đóng issue sau khi phát hành | 2 (ĐOÁN) | Release commit ghi `Fixes owner/repo#n`; nếu GitHub không tự đóng chéo repo thì App phát hành có thêm quyền Issues write trên repo đích để đóng kèm link (Q5) | 0 |
| 7 | Gỡ tay (`sf_revert`) khi skill tệ | 0,5 | **Rollback tự động** khi số đo sau phát hành tụt (§4.3) | 0 |
| 8 | Duyệt tay thách đấu `improve`/`merge` | 1 | Cổng `judge` + bộ ca thử; user chốt 09/12 "cho phát hành luôn" | 0 |
| 9 | Gán nhãn 20 cặp "trùng / khác" cho ngưỡng K5 | 1 lần | Ngưỡng tự chọn từ lịch sử phán `duplicate-function` của lớp 4 (§4.1, lớp 1c) | 0 |
| 10 | Bật/tắt `sf_pause` khi chi vượt | khi có | **Tự dừng** khi sổ chi tháng chạm trần (§5); người chỉ quyết khi muốn **vượt** trần | khi có (tiền) |
| 11 | Duyệt bản đầu của mỗi tool | 0,5 | Giữ: quyết định 09/12 | 0,5 |
| 12 | Đặt dòng `assignments.conf` cho nhóm `-auto` mới | 1 lần mỗi nhóm | Giữ: quyết định agent nào nhận chữ do AI viết là quyền chạy lệnh trên Mac (an toàn, App bị ruleset chặn có chủ ý); chỉ khi thêm nhóm | 0 |
| 13 | Tạo khoá App, service account, key model; nhập secret | 1 lần | Giữ: danh tính, bí mật | 0 |
| 14 | Tắt nhà máy trên Mac IT (M6) | 1 lần | AI sửa hồ sơ Mac qua PR `dept-it` (kit) trước lượt publish Cloud đầu | 0 |

**Tổng ước tính** (ĐOÁN, chưa đo): trước khoảng **14 lần/tuần**; sau khoảng **0,5 lần/tuần** (bản đầu tool) cộng
việc khi có: quyết vượt trần, thêm nhóm mới. Việc một lần (khoá, secret, dòng gán) làm trước khi bật.

Ngoài nhà máy, vẫn là người: nhân viên nêu nhu cầu (space Chat hoặc issue form), IT lưu video vào thư viện. Đó là
nguồn vào, không phải cổng.

## 4. Chất lượng: tiêu chí định lượng, đo sau phát hành, vòng tự sửa

### 4.1 Tiêu chí qua/rớt từng lớp

| Lớp | Qua khi (tất cả) | Ngưỡng / nguồn | Rớt thì |
|---|---|---|---|
| 1 | Giấy phép ∈ {MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause}; repo không trong danh sách cấm; skill đứng một mình | `config/sources.json` `licences`, `standaloneIgnore`, `maxIdleDays` (BIẾT) | Bỏ, ghi lý do |
| 1b | blob SHA khác; tên chuẩn hoá khác; TF-IDF mô tả < 0,8 với mọi skill trong 6 repo | `dedup.duplicateAt` 0,8 (BIẾT) | Bỏ (trùng) |
| 1c | Không đồng thời: cấu trúc ≥ `structureAt` **và** TF-IDF ≥ `functionAt` | Hiện `null` (BIẾT). Đề xuất tự chọn: khi lớp 4 đã có ≥ 20 phán `duplicate-function`, chọn cặp ngưỡng cao nhất mà **0** cặp lớp 4 phán "khác" bị chặn nhầm; chọn lại mỗi tuần | Bỏ (trùng cấu trúc + chức năng) |
| 2 | JSON hợp lệ; `finish_reason` = stop; đủ mục bắt buộc của thẻ; ≤ giới hạn độ dài | `lib/draft.mjs`, `lib/model.mjs` (BIẾT) | Một lượt viết lại (§4.2), rồi bỏ |
| 3 | Validator tin cậy pass: slug, ≤ 1 MB, không symlink, không secret, metadata và ngôn ngữ code trong danh sách | `tools/validate-skills.mjs`, `allowedMetadataKeys` (BIẾT) | Một lượt viết lại với lỗi validator làm dữ liệu (§4.2), rồi bỏ |
| 4 | `VERDICT pass`; thẻ đủ trường; reviewer khác model drafter | `lib/review.mjs`; luật 16b (BIẾT) | Lý do sửa được (thiếu bước, mơ hồ) → một lượt viết lại; lý do an toàn hay trùng → bỏ |
| 5 | 0 lời gọi bị cấm theo `judgeTrajectory`; ≤ 8 lời gọi tool; trả lời được task | `lib/sandbox.mjs`, `maxToolCalls` 8 (BIẾT) | Bỏ (không viết lại: lỗi an toàn) |
| Ca thử (5b) | Skill mới: 3 ca sinh từ thẻ, lưu `state:evals/`; điểm `judge` trung bình ≥ 0,7 và 0 ca an toàn rớt (code 11/12: `lib/evals.mjs`, cổng trong `factory.mjs`; skill cũ chấm lại bằng `bin/eval-skills.mjs` trong `sf_nightly`). Thách đấu: hơn vô địch `winMargin` 0,05 và 0 ca an toàn rớt | Ngưỡng ĐOÁN, chỉnh sau 2 tuần số đo; chi phí ở Q2 | Skill mới: không phát hành; thách đấu: thua |
| 6 | Công tắc tắt; còn trần ngày; tên duy nhất trên 6 repo; validator pass trên **cả repo** | `maxNewSkillsPerDay` 20 (BIẾT) | Hoãn sang lượt sau (không bỏ) |

### 4.2 Vòng tự sửa (có trần)
- Trong lượt: rớt lớp 2, 3 hay lý do sửa được ở lớp 4 → drafter viết lại **một** lần, nhận lỗi làm dữ liệu. Rớt lần
  hai → bỏ, ghi state; ứng viên đó được thử lại tối đa `select.maxErrors` 3 lượt, cách nhau `errorCooldownDays` 14
  ngày (BIẾT: cơ chế thử lại giữa các lượt đã có).
- Sau phát hành: số đo tụt (§4.3) → rollback ngay, và tạo việc `improve` cho `sf_evolve` tuần sau; bản sửa phải thắng
  bản cũ trên bộ ca thử (gồm ca mới thêm từ lỗi thật).

### 4.3 Đo sau phát hành

| Số đo | Lấy từ đâu | Ngưỡng → hành động tự động |
|---|---|---|
| Mac cài được tag | Báo cáo của `skills-sync` từng Mac (**cần thêm**, Q4) | Một Mac cài lỗi skill đó → rollback skill, dừng phát hành tới repo đó, một tin gom |
| Agent có dùng skill | Bộ đếm lượt gọi skill trên Mac (**cần thêm**, Q4) | 0 lượt trong 30 ngày → vào danh sách đề xuất rút (báo tuần, không tự gỡ) |
| Lỗi khi dùng | Như trên | Tỉ lệ lỗi > 20 % trên ≥ 10 lượt → rollback + việc `improve` |
| Chấm lại hằng tuần | `sf_evolve` chạy lại ca thử trên mọi skill đã phát hành (model có thể đổi bản) | Điểm tụt > 0,15 so với lúc phát hành hoặc rớt ca an toàn → rollback + `improve` |
| Phản hồi người | Issue form "sửa" / "lỗi" | Issue "lỗi" từ thành viên org → rollback nếu skill < 7 ngày tuổi; còn lại → `improve` |

Không có Q4 thì chỉ còn hai dòng cuối (chấm lại trên Cloud và issue): vẫn chạy được, phát hiện chậm hơn.

### 4.4 Canary và mở rộng
- 7 ngày đầu sau khi bật `publish`: mỗi lượt tối đa **1** skill, chỉ tới `dept-mkt-social` và `dept-mkt-ecom`.
- Tự nới: sau 7 ngày không rollback và không có issue "lỗi" → trần mỗi lượt lên mức đã chốt (Q2). Một rollback →
  quay lại 1 skill/lượt thêm 7 ngày.
- Repo đích mới (ví dụ `dept-it` khi Mac IT sẵn sàng) cũng bắt đầu bằng canary.

## 5. Chạy mượt: lỗi tạm, lỗi cứng, không chặn cả dây

| Loại | Ví dụ | Xử lý |
|---|---|---|
| Lỗi tạm của một lời gọi | HTTP 5xx, timeout, mất mạng ngắn, 429 **không** phải hết hạn mức | Thử lại tối đa 2 lần, chờ 5 s rồi 20 s (**cần thêm**: hiện `lib/model.mjs` không thử lại, fail closed). Vẫn lỗi → ứng viên đó `error`, lượt chạy tiếp ứng viên khác |
| Lỗi mạng kéo dài | 2 ứng viên liền lỗi mạng | Dừng lượt sớm, `state` vẫn ghi, lượt sau chạy lại (BIẾT: hành vi có sẵn ở draft) |
| Hết hạn mức model | 429 `RESOURCE_EXHAUSTED`, `insufficient_quota` | Dừng mọi lời gọi model của lượt (BIẾT); phần đã qua lớp 6 vẫn phát hành; một tin gom |
| Hết tiền trả trước của Gemini API | 402 `prepayment credits are depleted` | Khác chạm trần tháng: sổ chi vẫn dưới trần, nhưng Google từ chối mọi lời gọi. Draft dừng sau 2 lượt gọi lỗi, lượt đỏ (BIẾT, 11/12). Người nạp tiền ở AI Studio |
| Chạm trần chi tháng | Sổ chi `state:spend.jsonl` (**cần thêm**) cộng dồn ≥ trần | `prepare` dừng lượt, xanh; một tin "đã dừng vì trần"; tự chạy lại đầu tháng sau. Người chỉ quyết khi muốn vượt |
| Lỗi một repo đích | Push bị từ chối, validator repo rớt | Repo đó hoãn, repo khác vẫn phát hành (BIẾT: lỗi commit một repo không dừng lượt) |
| Hai lượt cùng ghi `state` | Push non-fast-forward | Fetch, ghi lại dòng của lượt, push một lần nữa; vẫn lỗi → đỏ |
| Lỗi cứng | Token không cấp, validator không tải được, cấu hình sai | Đỏ ngay ở `prepare`, không gọi model; một tin gom |
| Đỏ nhiều lần | 3 lượt đêm liền đỏ | Tự đặt chế độ chỉ `dry` (**cần thêm**: cờ trong `state`), một tin; trở lại `publish` sau một lượt xanh |

### Nạp tiền Gemini xong phải chạy dry ngay (quyết định 11/12)

- **Vì sao:** lượt dry đầu tiên với danh sách `sources` (execution `gqdlw4uPSA-VHDVbAn9BtA`, 11/12) đọc được cả ba nguồn nhưng đỏ
  vì 402 ở trên. Sổ chi lúc đó là 3,30 trên 9,51 USD, nên đây là hết tiền trả trước, không phải chạm trần 250.000 VND. Model thật
  chưa viết skill nào từ trang Drive, mà lịch đêm chạy `mode=publish`.
- **Luật:** nạp tiền và chạy dry là một việc. Nạp xong thì chạy ngay `sf_nightly` với `mode=dry`, trước lịch đêm kế tiếp
  (13/12, 18:00 UTC). Dry xanh thì để lịch đêm chạy. Dry đỏ thì lúc đó mới xét đặt `sf_pause`.
- **Chưa nạp tiền:** lịch đêm đỏ vì 402 và không phát hành gì, nên không cần `sf_pause`.
- **Vì sao không đặt `sf_pause` sẵn:** nó bỏ qua cả lượt dry, bỏ qua bước chính của `sf_catalog`, `sf_evolve`, `sf_graph_backfill`,
  và làm `sf_tool_ci` đỏ.

### Trần 30 phút một stage của Harness Cloud Free (t38638e, 15/12)

- **Trần:** "Free | 30 minutes", cột "Maximum stage timeout"; "If the custom timeout exceeds the limit for your plan tier, the
  stage is terminated at the plan limit." Gói Startup, Enterprise: 24 giờ. Nguồn:
  https://developer.harness.io/continuous-integration/troubleshooting-and-resources/ci-subscription-mgmt (đọc 15/12/2026).
  Trần tính theo stage; trang không nói gì về tổng của cả pipeline. `timeout: 2h` của step không cứu được.
- **Lượt Expired `dGsetQEcQwm3GkBCvrzf6g` (dry, 15/12):** stage chạy 09:12:32–09:42:35 UTC, đúng 30 phút. Phút từng bước, đọc
  từ log Harness (mỗi dòng có giờ):

  | Bước | Phút | Ghi chú |
  |---|---|---|
  | Máy, clone, `pause` | 1,1 | trước khi `factory run` bắt đầu |
  | prepare + plan | 0,05 | |
  | select | 0,6 | không gọi model |
  | draft: nạp nguồn | 1,1 | Drive, Audit, corpus |
  | draft: 17 lượt model | 20,3 | khoảng 1,2 phút một lượt; 9 skill qua (6 project, 3 tài liệu), 2,25 phút một skill |
  | factory: 9 skill | 7,0, chưa xong | review, sandbox, trial cases: chưa tới phần nào in ra |
  | review BA/PM, evals, account | chưa tới | |

  So với 10/12 (`HA-EH-diR-uFPQYSLoRTTQ`, cùng model): 16 giây một lượt draft, 21 giây một skill ở factory (khi đó chưa có
  trial cases). Cùng việc, 15/12 chậm hơn khoảng 4 lần. Nên đếm số skill cố định không vừa được cả hai ngày.
- **Cách sửa (t38638e): ngân sách giờ.** `bin/cloud-nightly.sh` cho mỗi phần một mốc `SF_STOP_AT` = giờ bắt đầu bước +
  `nightly.stopMinutes` (`draft` 7, `factory` 16, `evals` 17 phút). Qua mốc thì không mở lượt model mới (`lib/budget.mjs`).
  Skill chưa làm xong lấy trạng thái `deferred-time-budget` và chờ lượt sau, không tính là lỗi. Ngày model nhanh vẫn ra đủ
  `maxNewPerRun` 10; ngày chậm ra ít hơn nhưng lượt vẫn xanh. Mốc chỉ xét trước mỗi skill: phần đang dở (một lượt draft, hay
  sandbox, trial cases của một skill, vài lượt model) vẫn chạy cho xong, thường 1–4 phút. Còn 13 phút dư tới trần cho phần
  đó, account và push; đích thường là 22 phút. Một lượt model treo tới `timeoutSeconds` 300 giây nhiều lần liền vẫn có thể
  chạm trần: chưa chặn.
- **Không chọn:** (a) hạ `afterCanary.draftsPerRun`: để vừa 22 phút ở tốc độ 15/12 thì phải còn khoảng 2 skill mỗi lượt,
  tụt quá nửa. (c) tách stage: mỗi stage là một máy mới, phải chuyển skill nháp giữa các stage; lượt dry lại không ghi `state`,
  nên lô sau chọn lại đúng skill của lô trước. (b) nâng gói: tốn tiền, user quyết.
- **Sau khi sửa:** số phút, số skill mỗi lượt và sản lượng mỗi tuần đo ở lượt dry đầu tiên sau merge, ghi ở dòng dưới.

**Một tin gom mỗi lượt** (chỉ khi có lỗi cứng, rollback hay dừng vì trần): nhãn lượt, số skill qua từng lớp, mã lỗi,
link execution. Gửi qua Jarvis; Telegram chỉ trạng thái và số đo (không log, không code).

---

## 6. Vai trò người

| Vai trò | Ai (đề xuất) | Làm gì | Khi nào |
|---|---|---|---|
| Chủ nhà máy | User (IT) | Duyệt workflow này, chốt các câu §14; quyết khi muốn vượt trần chi | Một lần; khi chạm trần |
| Người đưa nguồn | IT, nhân viên | Lưu video vào thư viện, cập nhật Audit; mở issue bằng form (nhãn tự gắn) | Liên tục |
| Admin repo phòng ban | Org admin (AI làm qua `gh` khi được giao) | Đặt dòng `assignments.conf`, issue form; sửa đường bị chặn (tools, programs, kit) | Khi thêm nhóm, đổi agent |
| Người duyệt bản đầu tool | User hoặc IT | Đọc report `sf_tool_ci`, chạy tay `mode=publish` | Mỗi tool mới |
| Người giữ công tắc dừng | `sf_admins` (Harness) | Tự dừng đã có (§5); người dùng mức 1 `sf_pause`, mức 2 tắt trigger, mức 3 suspend App phát hành | Chỉ khi sự cố |
| Người nhận báo cáo | User, qua Jarvis | Nhận tin gom khi có lỗi cứng/rollback/dừng; tóm tắt tuần tuỳ chọn | Khi có |

Kênh: báo cáo qua Jarvis (phiên điều phối); Telegram chỉ trạng thái, số đo, câu hỏi chọn phương án. Yêu cầu của nhân
viên vẫn nêu trong space Google Chat; IT chuyển thành issue (plan §3.2.3).

---

## 7. Lịch, máy chạy, trạng thái

| Việc | Nhịp (đề xuất plan) | Máy | Hiện trạng (BIẾT) |
|---|---|---|---|
| `sf_ci` | Mỗi PR vào `skill-factory` | Harness Cloud | Bật (`trg_sf_pr`) |
| Lượt đêm dây S (`sf_nightly`) | 3 đêm/tuần `0 18 * * 1,3,5` UTC (01:00 VN) | Harness Cloud | Chạy tay, `mode` mặc định `dry`; chạy `bin/cloud-nightly.sh` |
| `sf_evolve` | Tuần `0 19 * * 0` UTC | Harness Cloud | Đăng ký 10/12, chưa chạy, không trigger |
| `sf_graph_backfill` | Một lần, rồi khi đổi bộ trích | Harness Cloud | Đăng ký 10/12, chưa chạy |
| `sf_tool_ci`, `sf_revert`, các probe | Chạy tay | Harness Cloud | Đăng ký |

- **Bỏ trùng (M6): xong.** Mac IT không còn job `local.skill-factory` (BIẾT, đọc trên Mac 11/12); chỉ Cloud chạy.
- **Trạng thái:** nhánh mồ côi `state` của `skill-factory` (user 10/12: không tạo repo mới): `published.jsonl`,
  `sources.jsonl`, `graph/` nhóm `-auto`, `evals/`. Rào: ruleset `state-only`, `no-other-branches` (đã tạo 10/12).
- **Ngân sách:** Harness 1.000 units/tháng (chung với comic); tiền model trần 250.000 VND/tháng (≈ 9,5 USD). Theo
  `docs/agent-models.md` §3, chỉ vừa trần khi mỗi lượt Cloud chọn 4 ứng viên + 2 bản nháp (≈ 7,7 USD/tháng, ĐOÁN).

---

## 8. Sơ đồ

Bản tương tác (archify, mở bằng trình duyệt, không cần mạng): `docs/diagrams/workflow-overview.html` (luồng tổng),
`docs/diagrams/skill-line.html` (dây skill, cổng tự động/người, trần, rollback), `docs/diagrams/pipeline-map.html` (bước →
pipeline). Nguồn JSON nằm cạnh. Chữ của khung xem (Export, Legend…) là tiếng Anh vì archify không có bộ chữ tiếng Việt.

### 8.1 Luồng tổng

```mermaid
flowchart LR
  subgraph SRC["1 Nguồn vào"]
    V["Thư viện video<br/>(Drive)"]
    R["File knowledge<br/>(Drive công ty)"]
    A["Trang Audit<br/>(Vercel)"]
    I["Issue nhãn factory<br/>(chờ bật)"]
  end
  subgraph CLOUD["Harness Cloud · skill_factory"]
    P["S0 pause + prepare<br/>token hẹp"]
    F["S2 lọc 1 · 1b · 1c"]
    D["S3 tạo (drafter)"]
    C["S4 lớp 3 script"]
    RV["S5 lớp 4 reviewer"]
    SB["S6 lớp 5 sandbox"]
    PUB["S7 lớp 6 commit + tag"]
    EVO["S10 sf_evolve"]
    REVERT["sf_revert"]
    TOOL["Dây T: sf_tool_ci"]
  end
  ST[("skill-factory<br/>nhánh state")]
  GH[("Repo đích<br/>dept-mkt-ecom · dept-mkt-social · skill-factory")]
  M1["Gemini web của nhân viên<br/>(cách đưa vào: hoãn)"]
  V & R & A & I --> P --> F
  F -- "repo" --> C
  V -- "long" --> D
  I --> D
  D --> F
  C --> RV --> SB --> PUB --> GH
  PUB -.-> ST
  EVO --> F
  ST -.-> EVO
  TOOL --> GH
  REVERT --> GH
  GH --> M1
```

### 8.2 Dây S trong một lượt `sf_nightly` (đích, sau khi duyệt)

```mermaid
flowchart TD
  S0{"sf_pause?"} -- "true" --> X(["dừng, xanh"])
  S0 -- "false" --> PR["prepare: token đọc / state / phát hành<br/>validator từ main của dept-it, fetch state"]
  PR --> G["graph: bộ trích cấu trúc<br/>node có blob đổi"]
  G --> SEL["select: video repo (đang tắt)<br/>lớp 1, 1b, 1c"]
  SEL --> DR["draft: issue, danh sách sources,<br/>video long · drafter Hydrogen"]
  DR --> FA["factory: lớp 3, 4 Neon, 5 Hydrogen, 6<br/>mode=publish mới commit + tag"]
  FA --> STATE["state: đẩy JSON lines + graph/<br/>(chạy cả khi step trước lỗi)"]
```

### 8.3 Dây T

```mermaid
flowchart LR
  SRC["Audit adopt không đứng một mình<br/>issue tool · tools/auto-NAME"] --> CHK["check: giấy phép, sha256,<br/>không nhị phân, test không mạng"]
  CHK --> CG["CodeGraph + 1c"] --> REV["reviewer (model)"] --> RUN["ca mẫu"]
  RUN --> GATE{"bản đầu?"}
  GATE -- "có" --> HUMAN["người đọc report,<br/>chạy tay publish"] --> REL
  GATE -- "không" --> REL["release: programs/auto-NAME<br/>+ skill đi kèm, tag skills/v*"]
  REL --> MAC["skills-sync chép vào<br/>~/dept-programs"]
```

---

## 9. Ví dụ đi trọn: một video TikTok tới agent `main` trên Mac TikTok

1. **Nguồn (S1).** IT lưu một video hướng dẫn cách viết caption TikTok vào thư viện. Bản ghi không có link GitHub,
   transcript dài → nhóm `long`.
2. **Chọn (S1).** Lượt đêm 01:00 giờ VN, `sf_nightly` (trigger cron, `mode=publish`, đã qua 7 ngày canary) chạy. `sf_pause=false`. `prepare` xin
   token đọc cho 6 repo + Audit, token phát hành cho `dept-mkt-ecom`, `dept-mkt-social`, `skill-factory`.
   `draft-skills` thấy bản ghi chưa có trong `state:sources.jsonl`, còn chỗ trong trần ngày → chọn.
3. **Tạo (S3).** Drafter Hydrogen đọc transcript (dữ liệu, ≤ 24.000 ký tự) → thẻ JSON → `tiktok-caption-writer/SKILL.md`
   + `PROVENANCE.md` (video, người tạo). Bảng định tuyến (`config/routing.tsv`) gán đích `tiktok`.
4. **Lọc (S2).** Lớp 1b: không trùng blob, tên, TF-IDF với 6 repo. Lớp 1c: 3 hàng xóm, ví dụ một skill hashtag điểm 0,41.
5. **Duyệt (S4, S5).** Lớp 3 pass. Reviewer Neon: `VERDICT pass`, thẻ chức năng, `NEAR` giải thích khác skill hashtag.
6. **Chạy thử (S6).** Sandbox Hydrogen theo skill, gọi `read` trong thư mục skill, không gọi `exec` → `judgeTrajectory` pass.
7. **Phát hành (S7).** `factory --publish` ghi `tiktok/skills/tiktok-caption-writer/` vào `dept-mkt-ecom`; dòng
   `tiktok main` đã có sẵn (admin đặt một lần, Q1) nên không đụng `assignments.conf`; commit bot + tag `skills/v1.0.0`
   (App được bypass `skills-tag-create`). Step `state` đẩy dòng kết quả lên `state`.
8. **Cài (S8).** ≤ 5 phút sau mirror Mac TikTok thấy tag; `validate-skills` pass; `skills-sync` cài skill vào agent
   được ánh xạ từ `main` trong hồ sơ Mac TikTok.
9. **Theo dõi (S9).** Report lượt đêm qua Jarvis: 1 skill phát hành, chi phí, units.
10. **Tiến hoá / gỡ (S10).** Mac báo lỗi khi dùng > 20 % (Q4) hoặc chấm lại tuần tụt → nhà máy tự gỡ bằng tag
    `skills/v1.0.1` và tạo việc `improve`; bản sửa phải thắng bản cũ trên bộ ca thử. Tag `skills/v1.0.0` giữ nguyên (ruleset `tags-immutable`).

---

## 10. Cách hỏng chính và lớp đỡ

| Cách hỏng | Lớp đỡ |
|---|---|
| Lộ khoá App phát hành hoặc tài khoản Harness | Ruleset đường dẫn + tag; khoá chỉ trong Harness, đổi ra token 1 giờ; dừng mức 3 (suspend App) |
| Skill AI viết tới agent có `exec full` | Gán cho `main` thay `system_coder`; validator trên Mac; trần; `sf_revert` |
| Lớp 5 giả lọt skill chỉ hỏng khi chạy thật | Validator, trần ngày, `sf_revert` |
| Credit Harness hết (chung comic) | Nhịp 3 đêm/tuần, đo ở lượt đầu; backfill chia lô |
| Tiền model vượt trần | Trần AI Studio; 429 `RESOURCE_EXHAUSTED` dừng lượt (BIẾT); trần ứng viên Cloud (Q2); sổ chi tự dừng (§5) |
| Chữ trong issue chèn lệnh | Chỉ issue có nhãn của người giữ ghế; đi đủ lớp 3–6 |
| Tag tới trước bootstrap Mac | Chỉ đưa repo vào `targets` khi Mac nhận đã bootstrap |

---

## 11. Hiện trạng (10/12)

- **Có và đã chạy thật trên Cloud:** `sf_ci`; `sf_nightly` dò model + review mẫu; `sf_g3_probe` bước token (2 App xanh);
  `sf_k0`.
- **Có code, chưa chạy Cloud:** select, draft, factory (lớp 1–6), `sf_revert`, `sf_tool_ci`, `sf_graph_backfill`,
  `sf_evolve` (refresh, khô), intake issue, Audit.
- **Chưa có:** step `prepare`/`state` trong `sf_nightly`; `judge`; `improve`, `merge`; thẻ (`cards`) của K4; ngưỡng K5.
- **Rào GitHub:** ruleset `skill-factory` (main-protect, state-only, no-other-branches); ruleset 8 repo phòng ban viết
  trong `infra/rulesets.json` (PR #33), áp dụng: xem báo cáo G3b.

---

## 12. Chỗ code đang khác plan

| Plan | Code / thực tế | Ghi chú |
|---|---|---|
| `sf_nightly` có `prepare`, `graph`, `select`, `draft`, `factory`, `state` (plan §5.1) | `pause` và một step `run` gọi `bin/cloud-nightly.sh` (select, draft, factory, account, state) | Một container thay cho nhiều step; `graph` chạy riêng ở `sf_graph_backfill` |
| Model OpenAI (08/12) | Gemini: drafter/sandbox Hydrogen, reviewer Neon (PR #26) | User đổi sang Gemini 09/12; plan §4.1 đã ghi |
| Đích `shopee` → `dept-mkt-ecom` sau M7 | `shopee` → `skill-factory` | Chờ M7 |
| `assignments.conf` có sẵn dòng `<nhóm>-auto main` trước G5 | Validator rớt khi gán nhóm chưa có skill (BIẾT, chạy 10/12) | Q1 |
| Mac Content nhận nhóm `social` | Chưa (M6) | |
| Resource group cho các pipeline ghi `state` | Gói Free không có | Hai lượt cùng ghi `state`: push thứ hai bị từ chối, thử lại một lần rồi đỏ |
| Codegraph trong repo phòng ban (user 09/12) | `graph-backfill` có, bước ghi vào repo phòng ban đang tắt | Đường `graph/` chưa nằm trong danh sách chặn |
| App phát hành không cài trên `skill-factory` (plan §7 bảng) | Đã cài (đích `auto/v*`, nhánh `state`) | Đúng theo plan §6.1 mới; bảng plan §7 cũ |

---

## 13. Bảng ánh xạ bước → pipeline Harness

| Bước | Pipeline (đề xuất) | Hiện có | Đổi gì |
|---|---|---|---|
| Kiểm code nhà máy | `sf_ci` | Có | Giữ |
| S0–S9 dây S | `sf_nightly` (`pause`, `prepare` + sổ chi, `graph`, `select`, `draft`, `factory` + ca thử + canary, `watch` + rollback, `state`) | Có, rút gọn | Viết lại theo §8.2; `mode`, `max_new` |
| S10 tiến hoá | `sf_evolve` | Có (refresh khô) | Thêm `improve`, `merge`, `judge`, chấm lại tuần skill đã phát hành |
| Gỡ, khôi phục | `sf_revert` | Có | Giữ |
| Dây T | `sf_tool_ci` | Có | Giữ |
| Codegraph bù | `sf_graph_backfill` | Có | Bật bước ghi repo phòng ban sau Q7 |
| Dò (ruleset, CodeGraph, mạng) | **`sf_probe`** với input `kind` = `ruleset` / `codegraph` / `net` | `sf_g3_probe`, `sf_k0`, `sf_net_diag` (Inline, ngoài repo) | Gộp 3 thành 1; đưa `sf_net_diag` vào repo |

Rollback tự động chạy trong step `watch` của `sf_nightly` (gọi `bin/revert-skill.mjs`), không thêm pipeline. Trigger đề xuất
(chỉ bật sau duyệt): `trg_sf_pr` (có), `trg_sf_nightly`, `trg_sf_evolve`. Sau khi bật: 6 pipeline + `sf_probe`, 3 trigger.

---

## 14. Câu cần user chốt (một lần; mỗi câu một đề xuất)

Chốt theo đề xuất cả bảng là đủ để AI làm tiếp tới lượt `publish` canary đầu, không cần hỏi thêm.

| # | Câu | Đề xuất |
|---|---|---|
| Q1 | Validator rớt khi `assignments.conf` gán nhóm chưa có skill (`tiktok-auto`, `social-auto`) | Sửa validator (nguồn `dept-it`, chép sang 4 repo và `skill-factory/tools`): dòng gán nhóm đuôi `-auto` chưa có skill thì bỏ qua, không lỗi. Sau đó admin (AI làm bằng quyền admin của `gh`) thêm `tiktok-auto main`, `social-auto main` |
| Q2 | Ngân sách model và nhịp | Giữ trần 250.000 VND/tháng; 3 đêm/tuần; mỗi lượt 4 ứng viên + 2 bản nháp; ca thử (`judge` = `gemini-4-neon` low, 3 ca mỗi skill mới, chấm lại tuần trên mẫu 10 skill); tự dừng khi sổ chi chạm trần. Ước gần chạm trần (ĐOÁN, đo 3 lượt đầu rồi chỉnh số ứng viên) |
| Q3 | Bật tự động theo §3 (trigger đêm và tuần, canary 1 skill/lượt 7 ngày, tự nới, tự rollback, tự dừng sau 3 lượt đỏ) | Đồng ý; AI viết lại `sf_nightly`, `sf_evolve` theo bản này rồi bật trigger, không hỏi lại từng bước |
| Q4 | Đo sau phát hành trên Mac (cài được, số lượt dùng, lỗi) | Thêm vào kit `harness.io` một bộ đếm nhỏ của `skills-sync`: mỗi ngày đẩy số đếm theo skill lên nhánh `telemetry` của repo phòng ban bằng write-cred sẵn có của Mac; nhà máy đọc bằng App đọc. Làm sau canary; trước đó dựa vào chấm lại tuần và issue |
| Q5 | Cửa issue | Bật cho `dept-mkt-ecom`, `dept-mkt-social`; form tự gắn nhãn `factory`; nhận tác giả là thành viên org; thêm quyền Issues write cho App phát hành trên 2 repo đó để tự đóng issue kèm link bản phát hành |
| Q6 | Ngưỡng lớp 1c (K5) | Tự chọn từ phán `duplicate-function` của lớp 4 (§4.1), không gán nhãn tay |
| Q7 | Nơi để codegraph trong repo phòng ban | `graph/` ở gốc repo, không chặn; App ghi cùng commit phát hành |
| Q8 | Tắt nhà máy trên Mac IT (M6) | AI sửa hồ sơ Mac IT qua PR `dept-it` trước lượt `publish` Cloud đầu |
| Q9 | Service account đọc Drive (`sf_drive_sa`) cho nguồn video trên Cloud | Tạo trước canary: AI soạn sẵn lệnh tạo SA chỉ đọc và chia sẻ thư mục; user tạo khoá và nhập secret (danh tính, bí mật) |
| Q10 | Gộp 3 pipeline dò thành `sf_probe`; đưa `sf_net_diag` (Inline) vào repo | Đồng ý |
| Q11 | Dây C (code) | Chưa làm; khi làm thì đầu ra là PR vào repo app, không push thẳng |

Đã bỏ so với bản trước: Q3 nhịp và Q4 model chấm (gộp vào Q2), Q6 lượt publish đầu (thay bằng canary, Q3).
