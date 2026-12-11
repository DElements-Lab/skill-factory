# Tín hiệu từ Mac (`sf_signals`) và Evo công ty (`sf_evo`)

Viết 11/12/2026. Quyết định của user: ha26 (hai pipeline trong project `skill_factory`), ha27 (chỉ dùng Kho công ty), ha28 và ha33
(chỉ số đếm, tên skill, tên lệnh và module công khai được rời Mac), ha29 (báo qua issue GitHub). **BIẾT** = đã đọc trong code hoặc gọi API
ngày 11/12; **CHƯA VERIFY** = chưa chạy thật.

## 1. Đường đi

| Bước | Ở đâu | Việc |
|---|---|---|
| 1 | Cả 4 Mac (kit `dept-it`) | Đếm từ log của agent, ghi tệp cục bộ |
| 2 | Mac IT, mỗi sáng | Gom **IT và Content** thành một chuỗi JSON, gửi lại 7 ngày gần nhất tới URL của trigger `trg_sf_signals` |
| 3 | `sf_signals` (Harness Cloud) | Kiểm lại toàn bộ; sai một chỗ là bỏ cả gói. Đúng thì ghi `signals/<ngày>/<máy>.json` vào nhánh `data/signals` |
| 4 | `sf_evo` (10:00 giờ VN mỗi ngày) | So 14 ngày gần nhất với Kho công ty, cập nhật issue |

**Giới hạn (ha41, user chốt 11/12/2026): chỉ có số của IT và Content.** Shopee và TikTok nằm ở mạng khác, Mac IT không tới được nếu không có khoá
Cloudflare Access riêng, và user chọn không tạo khoá đó. Hai máy vẫn đếm tại chỗ; báo cáo của Evo không nói gì về chúng. Muốn thêm: tạo khoá, thêm
máy vào `machines` của `config/signals.json` trước, rồi vào kit.

**Một ngày không mất khi một lượt hỏng.** Mac gửi lại 7 ngày gần nhất mỗi sáng; bên nhận thay tệp cùng ngày và máy, không đổi gì thì không tạo commit.
Vì vậy `sf_pause`, trần 6 lượt hay một lần push lỗi chỉ làm mất số nếu kéo dài quá 7 ngày.

Cấu hình: `config/signals.json` (trần lượt ghi mỗi ngày 6, giữ 90 ngày, ngưỡng của Evo, danh sách tên công khai).

## 2. Gói tin

Chuỗi JSON gọn, tối đa 60.000 byte, mã base64url, đặt vào biến `payload`:

```
{"v":1,"sent":"YYYY-MM-DD","days":[{"day":"YYYY-MM-DD","machine":"shopee","summary":{"sessions":0,"events":0,"events_unread":0,
"tool_calls":0,"tool_results":0,"tool_errors":0,"unlisted_commands":0,"unlisted_modules":0},"skills":{},"commands":{},"modules":{}}]}
```

`lib/signals.mjs` từ chối cả gói khi: khoá lạ hoặc thiếu, sai kiểu, JSON không gọn hay có khoá lặp, tên ngoài `[A-Za-z0-9._+-]`, tên có 5 chữ số
liền nhau hoặc từ 9 chữ số trở lên (số điện thoại viết có dấu gạch), tên skill có chữ hoa hay dấu chấm, **lệnh hay module không nằm trong danh sách công khai** của
`config/signals.json`, ngày ở tương lai hoặc cũ hơn 20 ngày, `sent` cũ hơn 2 ngày (bấm chạy lại một lượt cũ), trùng máy và ngày. Lỗi chỉ nêu vị trí (`days[0].skills[2]`), không in giá trị.

- **Tên skill không có danh sách** (ha28: tên skill được rời Mac): skill do agent trên Mac tự viết là tín hiệu cần nhất. Rủi ro còn lại: ai đó đặt tên
  skill theo tên khách thì tên ấy vào Git. Đo 11/12 trên 4 Mac, 14 ngày: 23 tên ngoài Kho, không tên nào là tên người.
- Danh sách công khai là bản chép của `PUBLIC_TOOLS`, `PUBLIC_MODULES` trong `signals.py` (`dept-it`, `9f200d2`). Thêm tên mới: sửa ở đây trước,
  ở Mac sau; ngược lại thì gói bị từ chối.
- Bên nhận giữ sạch Git và issue, **không** giữ sạch Harness: gói bị từ chối vẫn nằm trong phần input của lượt chạy, người xem được project
  thì đọc được. Lớp chặn chính vẫn là bộ lọc trên Mac.
- Nhánh chỉ giữ 90 ngày, nhưng lịch sử Git vẫn còn bản cũ.

Lời gọi của Mac IT (dạng URL và body: developer.harness.io, custom triggers; CHƯA VERIFY với trigger này):

```
POST https://app.harness.io/gateway/pipeline/api/webhook/custom/<token>/v3?accountIdentifier=…&orgIdentifier=…&projectIdentifier=…&pipelineIdentifier=…&triggerIdentifier=…
Content-Type: application/json

{"payload":"<base64url>"}
```

- URL có token nên là bí mật: script đọc từ tệp, không đặt vào tham số lệnh (`ps` thấy), không ghi log.
- Trigger cố định `mode: write`; người gọi chỉ đưa được `payload`. Pipeline chỉ có hai input đó, nhánh code ghi cứng là `main`.
- **Điều kiện của trigger:** `payload` phải khớp `^[A-Za-z0-9_-]+={0,2}$`, nên một biểu thức `<+…>` không khởi động được lượt nào.
- **Chèn biểu thức:** `payload` chỉ vào biến môi trường `SF_PAYLOAD`, không có trong chữ của lệnh nào (test canh). Harness có thể tự tính một
  `<+…>` nằm trong payload trước khi bước chạy (CHƯA VERIFY, tài liệu không nói); kể cả ra một secret thì bộ kiểm cũng từ chối vì không phải
  base64url hay JSON đúng mẫu, và không in lại giá trị.

## 3. Việc của chủ hệ thống (một lần)

**a. Tạo nhánh `data/signals`.** Ruleset `no-other-branches` (BIẾT, đọc 11/12) chỉ cho người có quyền ghi tạo nhánh mới, App thì không. Tạo tay một
nhánh rỗng là đủ, không phải nới ruleset; sau đó App ghi tiếp được vì ruleset chỉ chặn lúc tạo:

```
Set-Location -LiteralPath "C:\Tuong\Claude-temp\skill-factory"; if ($?) { $c = git commit-tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904 -m "signals: start"; git push origin "${c}:refs/heads/data/signals" }
```

**b. Quyền issue cho App phát hành.** App `delements-sf-publisher` hiện chỉ có `contents:write` (BIẾT). GitHub → Organization settings → Developer
settings → GitHub Apps → `delements-sf-publisher` → Permissions & events → Repository permissions → **Issues: Read and write** → Save changes; rồi
Organization settings → GitHub Apps → App đó → duyệt quyền mới. Chưa làm thì `sf_evo` vẫn in báo cáo trong log nhưng lượt đỏ. Mỗi lượt
chỉ xin token `issues:write` cho riêng `skill-factory`.

**c. URL webhook cho Mac IT.** Làm sau khi `bin/infra.mjs` đã tạo trigger.
1. Harness → project `skill_factory` → Pipelines → `sf_signals` → **Triggers** → dòng `trg_sf_signals`, cột **Webhook**, bấm biểu tượng liên kết.
   Chép URL; nếu chỉ có **Copy as cURL Command** thì lấy phần `https://…` trong đó. Không dán URL vào chat, issue hay tài liệu.
2. Trên Mac IT, trong Terminal, gõ khối dưới, dán URL khi con trỏ đứng chờ rồi Enter (không hiện chữ, không vào lịch sử lệnh):

```
mkdir -p ~/.config/harness-oss && chmod 700 ~/.config/harness-oss && (umask 077; read -rs U; case "$U" in https://app.harness.io/gateway/pipeline/api/webhook/custom/*/v3\?*) printf '%s\n' "$U" > ~/.config/harness-oss/sf-signals-url && chmod 600 ~/.config/harness-oss/sf-signals-url && echo saved ;; *) echo "not the v3 webhook URL, nothing saved" ;; esac)
```

3. Account Settings → Default Settings → Pipeline → **Mandate Authorization for Custom Webhook Triggers** phải tắt (tài liệu ghi mặc định False).
   Bật thì Harness đòi thêm API key và lời gọi bị từ chối. Khoá của `infra.mjs` không đọc được mục này (403), nên xem bằng mắt.

Lộ URL: xoá trigger trong Harness, chạy lại `bin/infra.mjs` để có trigger mới (tài liệu: token không đổi được), lấy URL mới. Kẻ có URL chỉ chạy được
`sf_signals`: tốn credit, ghi đè số của 20 ngày gần nhất bằng số giả, dùng hết 6 lượt ghi của ngày (số thật đợi tới hôm sau), làm Evo mở tối đa 3
issue sai mỗi tuần; không ra chữ lạ nào ngoài tên skill đúng mẫu.

**URL không token (BIẾT, thử 11/12/2026):** `/webhook/custom/v2?…` không có token trả HTTP 400 "no longer supported for newly created custom webhook
triggers"; token giả trên `/v3` cũng trả 400. Cả hai không khởi động lượt nào, nên chỉ người có URL thật chạy được `sf_signals`. Còn CHƯA VERIFY: điều kiện
Regex của trigger chặn một payload `<+…>`; thử từ Mac IT sau khi có URL ở bước c.

Vì sao không dùng khoá service account: gói Free không có resource group tự tạo (`41dc4fb`), nên khoá đó sẽ chạy được mọi pipeline của project.

## 4. Evo báo gì

- **Thiếu:** lệnh hay module thiếu trên ≥ 2 máy hoặc ≥ 3 ngày, trừ tên mà một tool hay skill trong Kho đã mang. Skill chỉ nhắc tới tên thì không
  tính là đã có, chỉ được ghi kèm.
- **Skill:** đang dùng mà chưa có trong Kho; số skill đã phát hành mà 14 ngày không ai dùng.
- **Máy mất tín hiệu** từ 2 ngày trở lên, và **phần sự kiện không đọc được**.

Issue: một báo cáo cố định (nhãn `evo-report`, sửa tại chỗ mỗi ngày), và mỗi mục thiếu một issue theo mẫu "Tool mới" (nhãn `evo-gap`), tối đa 3 issue mới
mỗi tuần. Đóng issue thì Evo không mở lại cho tên đó. Đừng gỡ nhãn hay dòng đầu `<!-- sf_evo:… -->`, Evo nhận ra issue bằng hai thứ này. Evo **không**
gắn nhãn `factory`: nhãn đó là người duyệt cho nhà máy làm.

## 5. Kho công ty (CP4): đã có gì, thiếu gì

Đã có: `sf_catalog` dựng `catalog/` trên nhánh `state` (`catalog.jsonl` mỗi skill một dòng kèm thẻ chức năng, `CATALOG.md`, đồ thị cấu trúc, kết
quả duyệt); bước lọc trùng của nhà máy và `sf_evo` đọc từ đó. Còn thiếu cho phòng ban: chưa có lối để nhân viên hay agent trên Mac tra Kho (nhánh
`state` chỉ App và người có quyền ở `skill-factory` đọc được), bản danh mục chưa đi kèm tag `skills/v*` tới repo phòng ban, và tool trong
`programs/` chưa có dòng riêng, chỉ có skill đi kèm. Chưa dựng gì cho phần này.
