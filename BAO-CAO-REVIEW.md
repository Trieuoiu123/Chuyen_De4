# Báo cáo review SmartEL

Ngày review: 08/12/2026

## Phạm vi

- Rà cấu trúc Android Compose, Smart Review, theme, accessibility, dữ liệu cục bộ, Supabase và tài liệu phát hành.
- Đọc `BRIEF.md`, `DESIGN-1.9.md`, `SECURITY-REVIEW.md`, `supabase/README.md` trước khi sửa.
- Kiểm tra diff chưa commit, Git history, test source và các điểm chạm accessibility.

## Phát hiện và xử lý

1. Nút quay lại dạng icon trong màn Lesson chưa có nhãn TalkBack hoặc role button.
   Đã thêm `contentDescription`, `onClickLabel` và `Role.Button`.
2. Nút quay lại dạng icon trong màn Quiz có cùng lỗi accessibility.
   Đã thêm semantics tương ứng.
3. Smart Review đã có queue bounded, lọc ID stale, luật hai lần đúng liên tiếp, lưu bền vững và test domain.
   Không viết thêm test hình thức.
4. Không phát hiện secret mới trong phạm vi mã đã rà. Không sửa migration hiện hữu.

## Xác minh

- `git diff --check`: đạt.
- `./gradlew :app:testDebugUnitTest :app:assembleDebug --no-daemon --max-workers=2 --console=plain`: chưa chạy được.
- Nguyên nhân: JDK mặc định là 17, project yêu cầu Java 21; sau khi chọn JDK 21, máy thiếu Android SDK (`sdk.dir`/`ANDROID_HOME`).
- `./gradlew --stop`: đã chạy, không còn Gradle daemon.

## Khuyến nghị vận hành

- Cài Android SDK, thiết lập `local.properties` với `sdk.dir`, rồi chạy lại test/build bắt buộc.
- Chạy Maestro trên emulator hoặc thiết bị thật để xác minh TalkBack, font scale 200%, Night theme và Smart Review.
- Không đưa secret Supabase service-role, LiveKit secret, SMTP password hoặc access token vào repo.

## Kết luận

Thay đổi đã cải thiện khả năng sử dụng với TalkBack ở Lesson và Quiz, không thay đổi business logic hay format dữ liệu. Build cần được xác minh lại trên máy có Android SDK trước khi phát hành APK.
