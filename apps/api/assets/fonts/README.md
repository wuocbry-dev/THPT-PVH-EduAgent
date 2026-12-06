# Font Be Vietnam Pro (vẽ ảnh mạng xã hội, bước 54)

- Nguồn: https://github.com/google/fonts/tree/4662aa00aa3cbe69de11428b65ead922c2ab9683/ofl/bevietnampro
  (kho `google/fonts`, commit `4662aa00aa3cbe69de11428b65ead922c2ab9683`, tải ngày 2026-12-06).
- Giấy phép: SIL Open Font License 1.1 (`OFL.txt`). Cùng họ chữ với website (`next/font/google` ở `apps/web`).
- Dùng trong `apps/api/src/features/social/cards/` (worker vẽ ảnh đăng ký font ngay trong worker).
  Thư mục tính từ gốc gói `apps/api` (`assetsDir()`), chạy được cả khi test (.ts) lẫn bản build (dist).
  `nest build` không chép `assets/`: khi triển khai phải chép cả thư mục này cạnh `dist/`.

SHA-256:

```
7f738fe5c43c8872807b20e2d30d42163618de8a4daf7f48a939adac32c16847 *BeVietnamPro-Bold.ttf
44dbfa01553d227bec76ba6446c5618870a76a4a3297f41630dde859d0650d02 *BeVietnamPro-ExtraBold.ttf
b60832bfa0fcd015158112c64d7e3fdad3b0c6287d1823f85a3103636e845268 *BeVietnamPro-Medium.ttf
cd1ef6e9d7db28ad5cdb88a65ccbe693870e60d340b791f349d248342b4fe4c3 *BeVietnamPro-Regular.ttf
```
