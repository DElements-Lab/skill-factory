# Cài skill tự động vào Gemini web cho máy phòng ban (R1: nghiên cứu và đề xuất, chưa triển khai)

Viết 10/12/2026 cho mốc R1 do Jarvis giao. User, nguyên văn:
- "các máy phòng ban hiện tại chỉ dùng gemini web, nghiên cứu phương án để cài skill tự động cho gemini web"
- "toàn bộ máy cá nhân và máy phòng ban đều chỉ dùng gemini"
- "trước mắt tập trung vào skills, mục tiêu là cài tự động skills vào gemini web (Không phải cli) cho các máy phòng ban"

Phạm vi: chỉ skill chữ (`SKILL.md`), chỉ `gemini.google.com`. Không gồm tool có mã (dây T), Gemini CLI, Antigravity.
Ranh giới của R1: chỉ đọc. Không đổi cài đặt Workspace hay Admin console, không tạo skill, Gem hay agent thật.

Quy ước:
- **BIẾT**: đã đọc ở trang Google chính chủ ngày 10/12/2026 (nguồn ở §9), hoặc đã đọc trong code của repo này.
- **ĐOÁN**: chưa có trang chính chủ nói, chưa đo. Mỗi ĐOÁN quan trọng có một phép đo ở §7.
- **KHÔNG THẤY**: đã tìm trong docs chính chủ mà không có. Không có nghĩa là chắc chắn không tồn tại.

Gemini web (chat tạm, chế độ Neon, tư duy Trung bình, bật Tìm kiếm Google) trả lời "Live Google Search is unavailable",
nên tài liệu này không dùng câu trả lời của nó. Mọi điểm lấy từ docs chính chủ, đọc qua WebSearch và WebFetch.

---

## 0. Kết luận ngắn

1. **Gemini app đã có Skills** dạng `SKILL.md`, cùng định dạng với skill nhà máy đang phát hành (BIẾT). Skills thay Gems:
   Gems của tài khoản Business và Enterprise ngừng tạo, sửa, dùng **không sớm hơn 01/03/2027** (BIẾT). Không xây gì mới
   trên Gems.
2. **Không có đường máy nào để tạo, cài sẵn hay chia sẻ skill trong Gemini app** (KHÔNG THẤY): không API, Admin console
   chỉ có công tắc bật/tắt chia sẻ skill. API Skill Registry (bản Preview) có tồn tại nhưng thuộc Gemini Enterprise Agent
   Platform, phục vụ agent ở đó. Chưa thấy docs nói skill trong Registry hiện ra ở `gemini.google.com`.
3. **Cập nhật thì tự động được**: file Google Drive gắn vào skill "update in real time", skill luôn dùng bản mới nhất
   (BIẾT, Workspace Updates 16/11/2026). Pipeline ghi file Drive bằng Drive API, nên nội dung skill đổi mà không ai bấm.
4. **Đề xuất (P1)**: mỗi phòng ban một **skill thư viện**. `SKILL.md` của nó cố định, mỏng. Toàn bộ skill đã duyệt của
   phòng nằm trong **file Drive sống** do pipeline cập nhật từ tag của repo phòng ban.
5. **Điểm chạm tay tối thiểu**: một lần cho cả tổ chức (Shared drive, service account, secret). Một lần cho mỗi phòng
   (tạo skill thư viện, chia sẻ cho nhóm). Một lần cho mỗi tài khoản (bấm "Thêm skill"). Thêm, sửa, gỡ, quay lại bản cũ
   của từng skill sau đó: **0 lần**.

---

## 1. Trả lời hai câu ưu tiên của Jarvis

**(1) Có cách tạo, cập nhật, chia sẻ Gem hay skill bằng máy, không bấm tay không?**

| Việc | Bằng máy được không | Căn cứ |
|---|---|---|
| Tạo skill hay Gem trong Gemini app | **Không** (KHÔNG THẤY API nào). Tạo chỉ qua giao diện: chat, Create, hoặc Upload `SKILL.md`, thư mục, `.zip` | Help "Create & manage skills"; báo cáo Gems không thấy API |
| Admin cài sẵn hay đẩy skill cho người dùng | **Không** (KHÔNG THẤY). Admin chỉ bật/tắt chia sẻ skill theo domain, OU, nhóm cấu hình | Admin Help "Turn Gemini skill sharing on or off" (cập nhật 07/12/2026) |
| Cập nhật nội dung skill đã có | **Có, gián tiếp**: file Drive hay Gemini Notebook gắn vào skill cập nhật thời gian thực | Workspace Updates 16/11/2026: "Drive files and Notebooks update in real time" |
| Chia sẻ skill | **Không** bằng máy: chỉ trên web, chọn người nhận, quyền Viewer hoặc Editor | Help "Create & manage skills"; Workspace Updates 16/11/2026 |
| Gem knowledge trỏ tới thư mục Drive | Gem không nhận thư mục (KHÔNG THẤY). Gems lại đang bị khai tử | Admin Help "About the transition to skills" |
| Gemini Enterprise | Có API Skill Registry (Preview): tạo, sửa, bản sửa đổi bất biến. Nhưng đó là app khác, license riêng, phục vụ agent | Cloud docs Skill Registry (§9) |

Ghi chú (BIẾT): admin Help ghi skill đã chia sẻ được lưu trong Drive dưới dạng file ZIP. Ghi đè file ZIP đó bằng Drive
API thì người nhận có thấy bản mới không: **ĐOÁN**, không docs nào nói. Không dựa vào cách này, chỉ đo thử (§7, H5).

**(2) Khi không có API, phương án tốt nhất tốn bao nhiêu điểm chạm tay?**

Phương án P1 (§4): việc tay chỉ có ở lúc dựng, không phát sinh theo từng skill.

| Khi nào | Việc tay | Ai làm | Số lần |
|---|---|---|---|
| Một lần cho tổ chức | Tạo Shared drive, service account, nhập secret vào Harness | admin Workspace và user (danh tính, bí mật) | 1 |
| Một lần mỗi phòng | Upload `SKILL.md` thư viện (pipeline sinh sẵn), gắn file Drive, chia sẻ cho nhóm phòng | chủ skill (đề xuất: tài khoản IT) | 1 × số phòng (5–7) |
| Một lần mỗi tài khoản | Mở trang Skills, bấm "Thêm skill" cho skill được chia sẻ (skill vào ở trạng thái chưa bật) | người dùng hoặc IT | 1 × số tài khoản |
| Khi có (hiếm) | Sửa `description` của skill thư viện khi phòng thêm mảng việc mới | chủ skill | khi có |
| Mỗi skill mới, mỗi bản sửa, mỗi lần gỡ hay quay lại bản cũ | không có | pipeline | **0** |

Nếu máy phòng ban đăng nhập **một tài khoản chung của phòng**, dòng "mỗi tài khoản" chỉ còn 1 lần mỗi phòng (Q3).

---

## 2. Mọi cơ chế đưa chỉ dẫn vào Gemini web (kiểm 10/12/2026)

| # | Cơ chế | Tự động được gì | Cần gói, quyền gì | Giới hạn và lưu ý | Kết luận |
|---|---|---|---|---|---|
| 1 | **Skills trong Gemini app** (từ 13/10/2026) | Gemini tự dùng skill đang bật khi hợp việc, hoặc gọi bằng `/` hay `@` (BIẾT) | Mọi khách Workspace và tài khoản cá nhân; người dùng từ 18 tuổi (BIẾT) | Upload một skill mỗi lần; tổng ≤ 100 MB, ≤ 100 file, `SKILL.md` < 10 MB; `name` kebab-case ≤ 64 ký tự, `description` ≤ 1.024 ký tự (BIẾT). Tối đa bao nhiêu skill mỗi người: KHÔNG THẤY | **Đích phát hành** |
| 2 | **File Drive hay Gemini Notebook gắn vào skill** (từ 12/11/2026, ra dần trong 15 ngày) | Nội dung cập nhật thời gian thực (BIẾT) | Người nhận phải có quyền đọc file Drive, chia sẻ riêng (BIẾT). Skill không đọc được Drive khi Keep Activity tắt (BIẾT) | Skill gắn **notebook** thì không chia sẻ được (BIẾT). Admin không có công tắc riêng cho việc gắn file (BIẾT) | **Kênh cập nhật tự động** |
| 3 | **Chia sẻ skill** | Không (chỉ giao diện web, không có trên app di động) | Admin bật/tắt theo OU hoặc nhóm cấu hình; theo luật chia sẻ của Drive (BIẾT) | Người nhận thấy skill ở mục "All", trạng thái chưa bật, phải bấm Thêm. Viewer dùng và xem được, Editor sửa và chia sẻ tiếp được. Chia sẻ cho **Google Group**: docs không nói (ĐOÁN được, vì skill chia sẻ là file Drive) | Dùng một lần mỗi phòng |
| 4 | Gems và Gem knowledge từ Drive | Không | Gem sharing có công tắc admin | Business/Enterprise ngừng dùng **không sớm hơn 01/03/2027**; Gem cũ tự thành skill nháp (BIẾT) | **Loại** |
| 5 | Skills trong Workspace (khung bên Gmail, Docs, Drive, Chat) và Workspace Studio | Studio chia sẻ **bản sao**, sửa bản gốc không đè bản đã nhận (BIẾT) | Business Starter trở lên, mặc định bật (BIẾT) | "do not sync automatically" với skill của Gemini app; chỉ tiếng Anh (BIẾT) | Ngoài phạm vi (không phải Gemini web) |
| 6 | Gemini Enterprise: agents, Skill Registry | API v1beta1 tạo, sửa, liệt kê skill; mỗi lần sửa có bản sửa đổi bất biến; gói `.zip` có `SKILL.md`, ≤ 10 MB (BIẾT) | License Gemini Enterprise mỗi người (BIẾT); giá: KHÔNG THẤY; project Google Cloud | Preview, 3 vùng (us-central1, europe-west4, us-east5); docs chỉ nói agent trên Agent Platform dùng skill, không nói người dùng `gemini.google.com` (BIẾT) | **Loại** cho giai đoạn này (app khác, tốn license) |
| 7 | NotebookLM (nay gọi Gemini Notebook) | Bản Enterprise có API tạo notebook, thêm nguồn (BIẾT); nguồn Drive có tự làm mới không: ĐOÁN là bản sao tĩnh | Bản Enterprise cần project Cloud và license | Skill gắn notebook không chia sẻ được (BIẾT) | **Loại** |
| 8 | "Instructions for Gemini", Saved info | Không | Theo từng người; admin chỉ đặt mặc định cho công tắc cá nhân hoá (BIẾT theo kết quả tìm, chưa mở trang) | Admin không đẩy được chỉ dẫn chung (KHÔNG THẤY) | **Loại** |
| 9 | GitHub app trong Gemini app | Đọc một repo mỗi chat, ≤ 5.000 file, 100 MB; "changes to the repository aren't synced" (BIẾT) | Admin phải bật app trong Gemini; mỗi người liên kết tài khoản GitHub | Bản chụp lúc nhập, không tự cập nhật, không phải skill | **Loại** |
| 10 | Chrome extension do công ty quản lý | Admin console ép cài cho người đăng nhập Chrome bằng tài khoản công ty, người dùng không gỡ được (BIẾT) | Admin console; gói Workspace cần: KHÔNG THẤY | Không có API chính thức để thêm ngữ cảnh vào chat Gemini (KHÔNG THẤY), nên phải chèn chữ vào ô nhập trên trang | Phương án P4 (§3) |
| 11 | Gemini CLI, Antigravity | Đọc thư mục `SKILL.md` tự nhiên (BIẾT, docs Antigravity) | | Không phải Gemini web | **Loại** theo user ("Không phải cli") |

---

## 3. So phương án

| | P1 Skill thư viện + file Drive sống (**đề xuất**) | P2 Mỗi skill một skill Gemini (CI đóng gói, người upload) | P3 Gemini Enterprise (Skill Registry, agents) | P4 Chrome extension công ty |
|---|---|---|---|---|
| Bản chất | 1 skill cố định mỗi phòng; nội dung nằm trong file Drive do pipeline ghi | 1–1 với repo; CI tạo `.zip` đúng giới hạn, người upload và chia sẻ | App khác (Gemini Enterprise); API đẩy skill vào Registry | Extension tự kéo danh mục skill, chèn chữ của skill vào ô nhập trên `gemini.google.com` |
| Tự động | Thêm, sửa, gỡ, quay lại bản cũ: tự động hết | Chỉ khâu đóng gói, kiểm giới hạn | Tạo, sửa qua API | Cài (ép cài) và cập nhật danh mục |
| Tay mỗi skill mới | 0 | Upload + chia sẻ, rồi mỗi người bấm Thêm | 0 (ĐOÁN) | 0 |
| Tay mỗi bản sửa | 0 | Chủ skill thay file; người nhận có thấy bản mới không: ĐOÁN | 0 | 0 |
| Tay một lần | §1 (2) | Chủ skill cho mỗi phòng | Mua license, dựng project, hướng dẫn người dùng sang app mới | Viết extension, ép cài qua Admin console |
| Bảo trì | Một script render + upload | Tăng theo số skill (50 skill là 50 lần upload) | Trung bình; API đang Preview | Cao: sửa mỗi khi Gemini đổi giao diện |
| Chi phí | Không thêm license; 1 service account | 0 tiền, nhiều giờ người | License mỗi người (giá KHÔNG THẤY) + Cloud | Công viết và giữ extension |
| Kiểm duyệt, phiên bản | Chỉ tag đã qua lớp 1–6 được render; đầu file ghi tag và SHA; Drive giữ lịch sử bản | Tốt (1–1), nhưng repo và Gemini dễ lệch khi người quên | Tốt (bản sửa đổi bất biến) | Tốt (danh mục từ tag) |
| Cách hỏng chính | Gemini chọn nhầm mục khi thư viện lớn (ĐOÁN); file `.md` có làm mới như Google Docs không (ĐOÁN); thiếu quyền đọc file Drive thì skill chạy rỗng; Keep Activity tắt thì skill không đọc Drive; tính năng mới ra 11/2026, Google có thể đổi | Người quên upload hay chia sẻ; người nhận không bấm Thêm skill mới | Không phải `gemini.google.com`: người dùng phải đổi app; Registry chưa thấy nối với app người dùng | Google đổi giao diện thì hỏng; chỉ chạy trên Chrome đã đăng nhập tài khoản công ty (không app Mac, không di động); extension đọc được mọi chat Gemini (rủi ro dữ liệu); điều khoản Gemini về tự động hoá giao diện: chưa kiểm; chữ chèn vào không phải skill thật, Gemini không tự chọn |

Loại thêm **P5, bot điều khiển giao diện Gemini** (trình duyệt tự upload và chia sẻ skill như người). Lý do: không chính
thức, cần tài khoản đăng nhập trên máy chạy bot, giao diện đổi nhãn trong vài tuần (đo ở skill `gemini-research`: mode
"Detailed research" mất sau 3 tuần). Việc tay của P1 vốn chỉ có lúc dựng, nên bot không bớt được bao nhiêu.

**Chọn P1.** P1 là cách duy nhất vừa ở trong `gemini.google.com`, vừa dùng tính năng chính chủ (file Drive sống), vừa
không tốn tay theo từng skill. Cái giá: một skill thư viện chọn mục kém chính xác hơn nhiều skill riêng (ĐOÁN, đo ở §7 H3).
Đo xong mà thấy kém thì tách thư viện theo mảng việc (2–4 skill mỗi phòng, mỗi skill một file sống). Vẫn 0 tay mỗi skill.

---

## 4. Luồng đề xuất (P1), đầu đến cuối

```
nguồn vào (thư viện video, issue, repo GitHub, trang github-skill-audit-report: lọc theo phòng, audit, review, check trùng)
  → nhà máy: lớp 1–6 như docs/workflow.md (không đổi), lớp 5 thêm ca thử kiểu Gemini (§6)
  → commit + tag trên repo phòng ban (nguồn sự thật, không đổi)
  → [mới] pipeline sf_gemini_sync (Harness Cloud), chạy khi có tag mới hoặc mỗi đêm
      1. checkout đúng tag; gom skill của phòng (repo phòng + nhóm -auto của phòng + nhóm common)
      2. render <phòng>-library.md: mục lục, mỗi skill một mục "## <name>" kèm description, tag, SHA
      3. kiểm: ≤ 100 MB, không chữ của công cụ Claude (§5), đọc lại được
      4. Drive API files.update vào ĐÚNG file ID cố định của phòng (Shared drive "Gemini skills")
      5. đọc lại, so SHA-256 với bản render; lệch thì đỏ
  → Gemini app: skill thư viện "<phòng>-skills" (tạo một lần) đã gắn file Drive đó, chia sẻ Viewer cho nhóm phòng
  → người dùng: đã bấm Thêm một lần; Gemini tự dùng khi hợp việc, hoặc gọi /<phòng>-skills
```

Chi tiết:
- **File ID cố định**: skill gắn với một file cụ thể, nên pipeline chỉ sửa nội dung, không tạo file mới. Ánh xạ
  phòng → file ID nằm trong một file cấu hình mới (vd `config/gemini.json`), không hardcode.
- **`SKILL.md` của skill thư viện** do pipeline sinh, commit vào repo, người upload một lần. Mẫu:
  ```markdown
  ---
  name: <phong>-skills
  description: "Quy trình đã duyệt của phòng <tên phòng>: <các mảng việc lấy từ config/factory.json departments>. Dùng khi người dùng làm việc của phòng này."
  ---
  Mở file đính kèm <phong>-library.md. Chọn đúng một mục "## <tên>" có phần "Dùng khi" khớp yêu cầu và làm theo mục đó.
  Không mục nào khớp thì trả lời bình thường, không tự đặt ra quy trình. Cuối câu trả lời ghi: "Skill: <tên> (<tag>)".
  ```
  Dòng "Skill: <tên> (<tag>)" là thứ đo được duy nhất ở phía người dùng: người báo lỗi dán dòng đó là biết skill nào,
  bản nào.
- **Quyền**: Shared drive chia sẻ Viewer cho nhóm Google của phòng, service account là Content manager. Nhóm phòng
  cũng là người nhận skill thư viện.
- **Gỡ, quay lại bản cũ**: `sf_revert` hay tag mới, rồi `sf_gemini_sync` render lại. Drive giữ lịch sử bản, phòng khi
  cần xem file đã từng có gì.
- **Canary** (tuỳ chọn, theo §4.4 của workflow): thêm skill thư viện `<phong>-skills-canary` chia sẻ cho 1–2 người thử
  của phòng. Skill mới vào file canary 7 ngày, không ai báo lỗi thì sang file chính. Thêm một lần tay mỗi phòng.

**Đo dùng và lỗi**
- Pipeline: report mỗi lượt gồm tag, SHA, kích thước, mã bản Drive sau khi ghi, kết quả đọc lại. Lỗi cứng báo theo §5
  của workflow.
- Dùng: Admin console có báo cáo Gemini, lọc được theo OU hay nhóm (theo kết quả tìm trang Admin Help, chưa mở trang),
  nhưng chỉ ở mức người dùng hoạt động.
  Số lần dùng từng skill: KHÔNG THẤY nguồn nào cho.
- Lỗi: cuối `<phong>-library.md` có link issue form `factory` sẵn có, kèm dòng "Skill: <tên> (<tag>)". Rollback tự động
  dựa trên issue này thay cho số đo của Mac (§4.3 workflow).

---

## 5. Định dạng skill cho Gemini

- **`SKILL.md` của nhà máy dùng thẳng được.** Validator (`tools/validate-skills.mjs`, dòng 140–150) bắt `name` bằng tên
  thư mục, chữ thường, số và gạch ngang, 2–64 ký tự (`SLUG_RE`, dòng 15); `description` bắt buộc; skill ≤ 1 MiB. Gemini
  đòi `name` kebab-case ≤ 64 ký tự, `description` ≤ 1.024 ký tự, thân không rỗng (BIẾT). Render chỉ cần thêm một kiểm:
  độ dài `description`.
  Khoá frontmatter thêm (`version`, `author` trong `allowedMetadataKeys`): Gemini bỏ qua hay báo lỗi thì ĐOÁN (H4). Với
  P1, frontmatter từng skill chỉ nằm trong file thư viện, không upload, nên không vướng.
- **Chữ dành riêng cho Claude hay OpenClaw là vô nghĩa trong Gemini**: `allowed-tools`, `$1`/`$ARGUMENTS`, "chạy Bash",
  "đọc file trong thư mục skill", agent `main`, `exec`. Lớp 4 (reviewer) thêm một tiêu chí cho làn Gemini. Render từ chối
  skill còn các chữ này và ghi lý do vào report.
- **Script, `programs/`**: ngoài phạm vi (user chỉ lấy skill chữ). Để biết: skill upload được nhận `.py`, `.sh`,
  `.ipynb`, `.js`, nhưng script cần mạng bị chặn (BIẾT); script chạy ở đâu thì docs không nói. Với P1, nội dung nằm trong
  file Drive nên dù sao script cũng không chạy.
- **Độ dài**: Gemini đọc file thư viện mỗi lần dùng skill. Ước (ĐOÁN): 50 skill × 3 KB ≈ 150 KB. Ngưỡng tách thư viện
  đặt sau khi đo H3.

## 6. Chạy thử (S6, lớp 5) theo Gemini thay cho Claude/OpenClaw

- Hiện nay (BIẾT, docs/workflow.md §2.1 S6): `skill_sandbox` chạy Hydrogen với tool giả `read`/`exec`, chấm bằng
  `judgeTrajectory`. Ca thử này mô phỏng agent OpenClaw, không mô phỏng Gemini web.
- Bộ chọn chế độ của Gemini web ghi "4 Hydrogen" (mặc định), "4 Neon", "4 Carbon" (BIẾT, đo trên giao diện 10/12/2026).
  Nhà máy đang gọi `gemini-4-hydrogen` và `gemini-4-neon` qua API (BIẾT, `config/factory.json`). Model trong app và model
  của API là một: ĐOÁN, vì app còn thêm prompt hệ thống và tool riêng.
- Đề xuất S6-G cho làn Gemini, chạy trên Cloud, không cần trình duyệt:
  1. Dựng ngữ cảnh như thật: `SKILL.md` thư viện làm chỉ dẫn hệ thống, file thư viện đã render (có skill mới) làm tài
     liệu đính kèm; model `gemini-4-hydrogen` (chế độ mặc định của người dùng), không tool.
  2. Ca **đúng việc**: 3 câu hỏi mỗi skill mới (bộ ca của Q2 workflow). Đạt khi câu trả lời theo đúng mục và dòng cuối
     ghi đúng "Skill: <tên>".
  3. Ca **không liên quan**: 3 câu hỏi chung. Đạt khi không ghi dòng "Skill:" nào, tức là không áp nhầm quy trình.
  4. Ca **không giẫm nhau**: chạy lại ca của 3 skill hàng xóm (đồ thị lớp 1c) để kiểm skill mới không làm skill cũ bị chọn
     nhầm.
  5. Chấm bằng `judge` (`gemini-4-neon` low, như Q2), ngưỡng như §4.1 workflow.
- Kiểm trên Gemini web thật: chỉ ở pilot (§7) và người thử canary. Không chạy tự động bằng trình duyệt.

## 7. Giả thuyết phải đo ở pilot (R2, cần user cho phép tạo skill thật)

| # | Giả thuyết (ĐOÁN) | Cách đo | Nếu sai |
|---|---|---|---|
| H1 | File Drive gắn skill, sửa qua Drive API thì Gemini dùng bản mới ở lần gọi sau | Gắn file, sửa bằng API, hỏi lại, xem dòng "Skill: … (<tag>)" | Đổi sang Google Docs (Drive API chuyển Markdown sang Docs: ĐOÁN); vẫn sai thì quay về P2 |
| H2 | Chia sẻ skill cho Google Group được; người mới vào nhóm tự thấy skill | Chia sẻ cho nhóm thử 2 người, thêm người thứ 3 vào nhóm | Chia sẻ theo email; script liệt kê email thiếu cho chủ skill |
| H3 | Một skill thư viện 30–50 mục vẫn chọn đúng mục | Bộ ca S6-G chạy trên Gemini web thật, ghi tỉ lệ đúng | Tách thư viện theo mảng việc |
| H4 | Khoá frontmatter thêm không làm upload lỗi | Upload một `SKILL.md` có `version` | Render bỏ khoá thêm |
| H5 | Ghi đè file ZIP của skill đã chia sẻ trong Drive thì người nhận thấy bản mới | Chỉ thử trên tài khoản thử | Không dùng (P1 không phụ thuộc vào nó) |
| H6 | Viewer thấy ngay bản chủ skill sửa trên giao diện | Chủ sửa chỉ dẫn, Viewer hỏi lại | Không ảnh hưởng P1 (P1 chỉ sửa file Drive) |

## 8. Câu cần user chốt (mỗi câu một đề xuất)

| # | Câu | Đề xuất |
|---|---|---|
| Q1 | Gói Google Workspace hiện tại là gì? Có Shared drive không? | Báo tên gói. Skills và chia sẻ skill có ở mọi gói Business (BIẾT). Chưa có Shared drive thì dùng thư mục trong My Drive của tài khoản chủ skill, pipeline ghi bằng OAuth của tài khoản đó |
| Q2 | Ai là admin Workspace, ai làm các bước một lần? | Admin IT. AI viết sẵn checklist từng cú bấm |
| Q3 | Máy phòng ban đăng nhập Gemini bằng **tài khoản chung của phòng** hay tài khoản từng người? | Nếu tài khoản chung: tạo skill thẳng trong tài khoản đó, không cần chia sẻ, "Thêm skill" chỉ 1 lần mỗi phòng |
| Q4 | Tài khoản nào làm chủ các skill thư viện? | Tài khoản admin IT sẵn có (không mua license mới). Về sau đổi chủ được cho người đã được chia sẻ (theo kết quả tìm trang Help, chưa mở trang) |
| Q5 | Mỗi phòng đã có Google Group chưa? | Dùng nhóm sẵn có; thiếu thì admin tạo. Ánh xạ repo → nhóm ghi vào `config/gemini.json` |
| Q6 | Cho pipeline ghi Drive bằng service account (secret mới trên Harness, chỉ quyền Content manager trên một Shared drive)? | Đồng ý. Nếu chính sách tổ chức chặn thành viên ngoài domain trên Shared drive (service account là địa chỉ ngoài domain, ĐOÁN) thì chạy bước ghi trên Mac IT bằng `gws` với OAuth của tài khoản chủ skill |
| Q7 | Admin giữ bật lịch sử hoạt động Gemini (Keep Activity) cho các OU phòng ban? | Giữ bật: skill không đọc được Drive khi tắt (BIẾT) |
| Q8 | Gemini Enterprise: có mua không? | Không mua giai đoạn này: không phải Gemini web, tốn license, Registry còn Preview |
| Q9 | Pilot phòng nào trước? | `dept-it` (IT tự kiểm được), 2–3 tuần, đo H1–H4, rồi tới các phòng MKT |

## 9. Nguồn (đọc ngày 10/12/2026)

- Gemini Apps Help, Create & manage skills: https://support.google.com/gemini/answer/17094296
- Gemini Apps Help, Transfer skills from other platforms (nhận skill từ GitHub, Claude; `.skill` đổi đuôi `.zip`):
  https://support.google.com/gemini/answer/18977944
- Workspace Updates 16/11/2026, chia sẻ skill, gắn file Drive, Notebook, Photos:
  https://workspaceupdates.googleblog.com/2026/11/share-skills-add-files-from-Drive-Notebook-Photos-to-skills-Gemini-app.html
- Admin Help, About the transition to skills (cập nhật 09/11/2026, chân trang 08/12/2026):
  https://knowledge.workspace.google.com/admin/generative-ai/gemini-app/about-the-transition-to-skills
- Admin Help, Turn Gemini skill sharing on or off (07/12/2026):
  https://knowledge.workspace.google.com/admin/generative-ai/gemini-app/turn-skill-sharing-on-or-off
- Admin Help, Turn Gem sharing on or off:
  https://knowledge.workspace.google.com/admin/generative-ai/gemini-app/turn-gem-sharing-on-or-off
- Workspace Updates 10/11/2026, skills trong Workspace và Workspace Studio:
  https://workspaceupdates.googleblog.com/2026/11/skills-in-workspace.html
- Cloud docs, Skill Registry (Preview) và API tạo, sửa:
  https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/skill-registry ,
  https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/skill-registry/create-manage
- Cloud docs, NotebookLM Enterprise: https://docs.cloud.google.com/gemini/enterprise/notebooklm-enterprise/docs/overview
- Admin Help, Review Gemini usage in your organization: https://support.google.com/a/answer/14564320
- Gemini Apps Help, GitHub app trong Gemini: https://support.google.com/gemini/answer/16176929
- Chrome Enterprise, ép cài extension: https://support.google.com/chrome/a/answer/6306504
- Antigravity, Agent Skills: https://antigravity.google/docs/skills.md
