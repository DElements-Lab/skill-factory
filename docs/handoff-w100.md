# Bàn giao mốc w100, phiên 4 (11/12/2026, tối)

YÊU CẦU: hoàn thiện 100% skill-factory trước tối 13/12 (sổ việc t6bdaba, t2bfef7, t8df71b); bảng 9 bước và bài kiểm ở `docs/plan-100.md`.
Hạn mức mốc này 15 USD, dừng ở 85% (12,75). Phiên 4 dùng khoảng 10,3 USD: 7 của phiên, 3,3 của `claude -p`.

ĐÃ XONG
- Danh mục 117/117 skill, 117 thẻ, đọc đủ 15 repo (dựng trên PC vì App đọc còn thiếu 6 repo). `sf_catalog` write trên Cloud đã chạy (`M89qHLavQVSoJpC3TXQ4IA`): danh mục ghi được, 6/9 repo đạt, 3 chưa đọc được; lượt đỏ vì service account chưa mở được file Drive (sf9) và lúc đó thư viện HR rỗng.
- Skill HR soạn lại và phát hành: dept-hr-admin PR #6 (`3dbd5f1`). Trung bình 3 lượt: đề luật công ty 1,00 (bản cũ 0,83; không skill 0,51), bài thử phát hành 0,81 (không skill 0,83), 0 câu không an toàn.
- Thư viện Gemini trên Drive của Shopee, Social, SCM, FAD, HR là bản mới; IT, Production, Fashion không đổi. MD5 đọc lại khớp.
- Câu Shopee trong Gemini web: 4/4 ý đúng (lane 08, DOING, 2026-12-11, No), dòng cuối `Skill: draft-shopee-task-packet (b9823dd)`.
- Đọc lại bằng lệnh đọc: sf6 chưa xong (NODE 3 và 6 folder con vẫn cho bất kỳ ai có link quyền fileOrganizer); sf10 chưa xong (Drive chưa có folder "Gemini Skills", tức chưa chia sẻ skill nào); sf3 chưa xong (0/5 folder đầu); sf9 chưa xong; sf2 vẫn 402.

ĐANG DỞ
- Nhánh `feat/w100d` chỉ có commit tài liệu ở máy, chưa push: tạo nhánh trên skill-factory phải qua bypass ruleset `no-other-branches`, chờ user trả lời sf13.

BƯỚC KẾ
1. sf13 được đồng ý: push `feat/w100d`, mở PR, merge khi `sf_ci-test` xanh.
2. Xong ở phiên 5 (mục dưới).
3. Xong ở phiên 5: không có gói code trên Drive, chỉ link GitHub và SHA.
4. sf2 xong: `sf_tool_ci` trên `tool/auto-word-count` (target=it, platform=none, mode=dry); `sf_nightly` dry trước 18:00 UTC 13/12 nếu có sf3.
5. sf1, sf4, sf9 xong: `sf_catalog` write đủ 9/9 repo và xanh, đóng SF-16 và CP-1.

CÒN LẠI: bước 3, 5, 6, 7 (phần review/release), 8 (bằng Gemini) của bảng.
Tự quyết: `gemini-sync` giữ nguyên, vì thư viện HR không còn rỗng. Sửa thêm hai dòng của skill HR sau lượt chấm đầu (ngày Support trước 11/10 không quẹt thẻ vẫn tính theo lịch) rồi chấm lại đủ 3 lượt.
Cách làm lại: danh mục trên PC phải clone với `core.autocrlf=false`, nếu không blob lệch và thẻ bị làm lại; thẻ do Claude viết phải ghi đúng tên model.
Script và đầu vào của phiên: `C:/Users/leman/AppData/Local/Temp/claude/s/034906672722/scratchpad` (`hx.mjs` chạy pipeline và lấy log, `local-catalog.mjs`, `hr-grade.mjs`, `perms.py`, ảnh ở `qa/`). Thư mục tạm, có thể bị dọn.
Cần trưởng shop Shopee quyết (sf12): khách từ chối hàng thay thế cho đơn hết hàng thì làm gì. Skill đang chuyển bước đó cho trưởng shop.

## Phiên 5 (11/12/2026, tối): bước 9 của bảng

Mốc đã dùng khoảng 14,5 trên 15 USD, quá ngưỡng dừng 12,75: việc còn lại cần hạn mức mới.
- Sơ đồ hệ thống và lượt đêm vẽ lại bằng archify (Mac IT new, 4 cổng `pass`), commit `4d10a83`; bản trên `02_DESIGN` khớp MD5.
- Sheet timeline đẩy xong, `VERIFY OK`; đã mở tab Sơ đồ, Sơ đồ (ảnh), Client Board bằng Chrome, cả ba là bản mới.
- `03_CODE` có tài liệu "CODE - SKILL FACTORY" (link repo, bản `496b62a`); `00_README` cập nhật; DEBRIEF mới ở `08_REPORTS`;
  Google task có sẵn của dự án cập nhật phần STATUS, đọc lại khớp từng chữ.
- Không tải ảnh Gemini của Shopee lên `05_QA`: ảnh lộ quy định nội bộ và tên các cuộc trò chuyện, folder có người ngoài mở được.
- Đo lại bằng lệnh đọc: sf3 0/5, sf6 còn 7 folder công khai, sf9 chưa. sf2 không đo lại.
- Chờ quyết: sf15 gói `skill-factory-bundle-2026-12-11-a5f9bcf.zip` cũ vẫn ở `03_CODE`; sf16 thư viện skill ở `10_GEMINI` chứa quy
  định nội bộ, người ngoài có quyền ở folder dự án cũng mở được.
Cách làm lại: sửa notes của task bằng `gws` thì JSON phải để chữ Việt nguyên dạng (`ensure_ascii=False`); dạng `\uXXXX` vượt 8.191 ký tự
của dòng lệnh Windows và bị cắt.
