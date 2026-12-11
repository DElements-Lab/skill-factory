# Tín hiệu từ Mac (`sf_signals`) và Evo công ty (`sf_evo`)

Viết 11/12/2026. Quyết định của user: ha26 (hai pipeline trong project `skill_factory`), ha27 (chỉ dùng Kho công ty), ha28 và ha33
(chỉ số đếm, tên skill, tên lệnh và module công khai được rời Mac), ha29 (báo qua issue GitHub). **BIẾT** = đã đọc trong code hoặc gọi API
ngày 11/12; **CHƯA VERIFY** = chưa chạy thật.

## 1. Đường đi

| Bước | Ở đâu | Việc |
|---|---|---|
| 1 | Mỗi Mac (kit `dept-it`) | Đếm từ log của agent, ghi tệp cục bộ |
| 2 | Mac IT, mỗi sáng | Gom 4 máy thành một chuỗi JSON, gọi API chạy `sf_signals` |
| 3 | `sf_signals` (Harness Cloud) | Kiểm lại toàn bộ; sai một chỗ là bỏ cả gói. Đúng thì ghi `signals/<ngày>/<máy>.json` vào nhánh `data/signals` |
| 4 | `sf_evo` (10:00 giờ VN mỗi ngày) | So 14 ngày gần nhất với Kho công ty, cập nhật issue |

Cấu hình: `config/signals.json` (trần lượt ghi mỗi ngày 6, giữ 90 ngày, ngưỡng của Evo, danh sách tên công khai).

## 2. Gói tin

Chuỗi JSON gọn, tối đa 60.000 byte, mã base64url, đặt vào biến `payload`:

```
{"v":1,"sent":"YYYY-MM-DD","days":[{"day":"YYYY-MM-DD","machine":"shopee","summary":{"sessions":0,"events":0,"events_unread":0,
"tool_calls":0,"tool_results":0,"tool_errors":0,"unlisted_commands":0,"unlisted_modules":0},"skills":{},"commands":{},"modules":{}}]}
```

`lib/signals.mjs` từ chối cả gói khi: khoá lạ hoặc thiếu, sai kiểu, JSON không gọn hay có khoá lặp, tên ngoài `[A-Za-z0-9._+-]`, tên có 5 chữ số
liền nhau hoặc từ 9 chữ số trở lên (số điện thoại viết có dấu chấm), **lệnh hay module không nằm trong danh sách công khai** của
`config/signals.json`, ngày ở tương lai hoặc cũ hơn 20 ngày, trùng máy và ngày. Lỗi chỉ nêu vị trí (`days[0].skills[2]`), không in giá trị.

- Danh sách công khai là bản chép của `PUBLIC_TOOLS`, `PUBLIC_MODULES` trong `signals.py` (`dept-it`, `9f200d2`). Thêm tên mới: sửa ở đây trước,
  ở Mac sau; ngược lại thì gói bị từ chối.
- Bên nhận giữ sạch Git và issue, **không** giữ sạch Harness: gói bị từ chối vẫn nằm trong phần input của lượt chạy, người xem được project
  thì đọc được. Lớp chặn chính vẫn là bộ lọc trên Mac.
- Nhánh chỉ giữ 90 ngày, nhưng lịch sử Git vẫn còn bản cũ.

Lời gọi của Mac IT (đường dẫn, header: `apidocs.harness.io`, pipeline-execute; CHƯA VERIFY với pipeline này):

```
POST https://app.harness.io/gateway/pipeline/api/pipeline/execute/sf_signals?accountIdentifier=…&orgIdentifier=TL_Delements&projectIdentifier=skill_factory&moduleType=CI
x-api-key: <khoá>          Content-Type: application/yaml

pipeline:
  identifier: sf_signals
  variables:
    - {name: mode, type: String, value: write}
    - {name: payload, type: String, value: "<base64url>"}
```

Không gửi `mode: write` thì lượt chỉ kiểm, không ghi.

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

**c. Khoá cho Mac IT.** Vào project `skill_factory` → **Access Control**:
1. **Resource Groups** → **New Resource Group**, tên `sf_signals_only` → Save. Phần Resources chọn **Specified**: Pipelines → chỉ `sf_signals`;
   Connectors → `gh_skill_factory`, `dockerhub_anon_sf`; Secrets → `sf_app_publish_key`; Variables → `sf_pause`. Save.
2. **Service Accounts** → **New Service Account**, tên `sf_signals_sender` → Save → **Manage Roles** → Add: vai trò có sẵn **Pipeline Executor**,
   resource group `sf_signals_only`. Không thêm dòng nào khác.
3. Mở service account đó → **API Key** → đặt tên, Save → **Token** → **Set Expiration Date** (đề xuất 90 ngày) → **Generate Token**. Token
   chỉ hiện một lần.
4. Trên Mac IT, trong Terminal, gõ khối dưới, dán token khi con trỏ đứng chờ rồi Enter (không hiện chữ, không vào lịch sử lệnh):

```
mkdir -p ~/.config/harness-oss && chmod 700 ~/.config/harness-oss && umask 077 && read -rs K && printf '%s\n' "$K" > ~/.config/harness-oss/sf-signals-key; unset K; chmod 600 ~/.config/harness-oss/sf-signals-key
```

**Dừng ở bước 1 nếu Harness không cho tạo resource group.** Ghi chép của nhà máy (`41dc4fb`) nói gói Free không có resource group tự tạo; tài liệu
Harness không nói rõ, và chưa thử lại. Đừng thay bằng `All Project Level Resources`: với vai trò Pipeline Executor, khoá nằm trên Mac IT sẽ
chạy được **mọi** pipeline, kể cả `sf_revert`, `sf_tool_ci` và `sf_nightly` ở chế độ phát hành. Khi đó chọn một:
- **Trigger webhook riêng cho `sf_signals`** (đề xuất): Harness cấp URL có token chỉ chạy được trigger đó, không cần service account; phải
  sửa phần gửi trên Mac IT và thêm một trigger.
- Project Harness riêng chỉ chứa `sf_signals`: ranh giới là project, nhưng phải đặt thêm connector và khoá App ở đó.

`bin/infra.mjs` không tạo các mục ở (c): khoá của nó (service account `sf_infra`, quyền project admin) đọc được service account, vai trò và
resource group, và vai trò đó có cả quyền tạo, nhưng cấp khoá là việc của người.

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
