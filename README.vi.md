> [!WARNING]
> **Ghi chú của bạn được lưu dạng văn bản thường.** Máy chủ, và Cloudflare là nền tảng nó chạy trên, đọc được mọi ghi chú, nhãn và ảnh. Bản fork này không có mã hoá đầu-cuối, nên máy chủ có thể tìm kiếm và làm việc với nội dung ghi chú. Để tìm ghi chú theo ý nghĩa, văn bản của mỗi ghi chú còn được gửi tới Cloudflare Workers AI (có thể tắt). Đừng lưu ở đây thứ gì mà Cloudflare hay người mở được tài khoản Cloudflare của bạn không được thấy.
>
> **Nâng cấp từ bản mã hoá sẽ xoá ghi chú của bạn.** Ghi chú đã mã hoá không thể chuyển đổi nếu thiếu khoá, nên migration `0007_plaintext_notes.sql` xoá các bảng `notes` và `vaults` cũ. Hãy xuất những gì cần ra Markdown trước, và dọn bucket R2 chứa ảnh sau đó (các object cũ không đọc được nữa).

<div align="center">

<img src="public/favicon.svg" width="80" height="80" alt="Logo NoteFlare" />

# NoteFlare

**Ghi chú của bạn, trên Cloudflare của bạn.**

App ghi chú đơn giản, không cần máy chủ — chạy miễn phí hoàn toàn, máy chủ của chính bạn đọc được, tuỳ biến theo ý bạn.

[English](README.md) · [Tiếng Việt](README.vi.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/homielab/noteflare)

![License: MIT](https://img.shields.io/badge/license-MIT-f6821f)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-f38020?logo=cloudflare&logoColor=white)
![Chi phí](https://img.shields.io/badge/chi%20ph%C3%AD-0%C4%91%2Fth%C3%A1ng-1c1b1a)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-%E1%BB%A7ng%20h%E1%BB%99-f6821f?logo=kofi&logoColor=white)](https://ko-fi.com/homielab)

<img src="docs/demo.gif" width="880" alt="NoteFlare: lọc theo nhãn, tìm kiếm, tick checklist, mở một ghi chú, chế độ danh sách, menu tài khoản, thả hai file Markdown để nhập, và giao diện tối" />

</div>

## ✨ Tính năng

- 📖 **Ghi chú dạng văn bản thường**: ghi chú được lưu dạng đọc được trong D1, nên máy chủ tìm kiếm được và công cụ khác dùng được. Không có mã hoá đầu-cuối; xem [SECURITY.md](SECURITY.md).
- 🔎 **Tìm ghi chú theo ý nghĩa**: chỉ một ô tìm kiếm. Nó khớp chữ bạn gõ ngay lập tức và cả khi offline; khi online, nó còn tìm ra ghi chú cùng nghĩa nhưng khác từ, tiếng Việt, tiếng Anh và nhiều ngôn ngữ khác ("caffeine và giấc ngủ" tìm ra ghi chú về cà phê và giấc ngủ). Tiêu đề và nội dung mỗi ghi chú được Cloudflare Workers AI (`@cf/baai/bge-m3`) biến thành vector sau khi bạn lưu và giữ trong D1; **việc này gửi văn bản ghi chú tới Cloudflare Workers AI**. Xoá binding `ai` khỏi `wrangler.jsonc` để tắt: khi đó tìm kiếm chỉ khớp chữ. Ghi chú có từ trước sẽ tìm được dần khi bạn tìm kiếm, hoặc cùng lúc bằng `noteflare reindex`. Chữ bạn gõ không phân biệt dấu và hoa thường, khớp nhiều từ theo thứ tự bất kỳ, và phần khớp được tô sáng trong kết quả.
- 🗂️ **Thư mục và danh sách chia theo thời gian**, kiểu Ghi chú trên iPhone: nhãn trở thành thư mục, ghi chú xếp theo Đã ghim, Hôm nay, Hôm qua, 7 ngày trước và tiếp theo.
- 💸 **Chạy miễn phí hoàn toàn**: một Worker, một database D1, Cloudflare Access — tất cả trên gói Free.
- 🎨 **Tuỳ biến theo ý bạn**: React, Tailwind, shadcn/ui thuần; một API Hono nhỏ và các file migration SQL thuần.
- 📝 **Ghi chú markdown**: tiêu đề, bảng, trích dẫn, code có tô màu cú pháp, checklist `- [ ]` tick ngay trên thẻ.
- 📌 **Sắp xếp theo cách của bạn**: ghim, nhãn, lời nhắc kèm danh sách đến hạn và thông báo khi đang mở ứng dụng (và cả khi đã đóng ứng dụng, nếu bạn bật cho thiết bị đó), lưu trữ, thùng rác tự dọn sau 30 ngày. Chọn nhiều ghi chú, hoặc tất cả, rồi gắn nhãn hoặc chuyển vào thùng rác một lần; đổi tên hoặc xóa nhãn ở mọi ghi chú, hoặc tạo bản sao của một ghi chú.
- 📥 **Kéo thả để nhập**: thả một thư mục Markdown (vault Obsidian cũng được), bản xuất Google Keep (kèm hình ảnh) hoặc bản xuất Evernote, Simplenote, Standard Notes, mọi ghi chú được nhập vào.
- 📤 **Xuất**: tải ghi chú cùng ảnh về dạng Markdown.
- 🖼️ **Ảnh và file** (tuỳ chọn): đính kèm ảnh, PDF hay bất kỳ file nào, lưu trong bucket R2 của riêng bạn. Xem mọi ảnh trong một thư viện, kèm tab File cho các file còn lại.
- 📱 **Cài như app, dùng được khi offline**: thêm NoteFlare vào màn hình chính. Đọc, viết không cần mạng; có mạng lại thì tự đồng bộ.
- 🔀 **Đồng bộ nhiều thiết bị thông minh**: hai máy cùng sửa một ghi chú thì được gộp theo từng dòng, giống `git merge`. Chỉ khi sửa cùng một dòng khác nhau mới tách thành bản riêng.
- ⚡ **Cập nhật tức thì**: sửa trên một thiết bị, các thiết bị khác đang mở thấy ngay, không cần tải lại.
- ✍️ **Trình soạn Markdown biết giúp bạn**: danh sách và checklist tự nối dòng khi nhấn Enter, Tab để thụt lề, một chạm để biến các dòng thành checklist hoặc khối code, và code dán vào tự nằm trong khối code, giữ nguyên thụt lề.
- 🌗 **Sáng/tối, dạng lưới hoặc danh sách, dùng tốt trên điện thoại**, phím tắt (nhấn `?` để xem), tôn trọng chế độ giảm chuyển động.
- 🔄 **Thông báo cập nhật và ghi chú phát hành ngay trong app**, do chính Worker của bạn kiểm tra, không theo dõi.
- 🌐 **Chín ngôn ngữ có sẵn** — English, Español, Français, Deutsch, Português (Brasil), Tiếng Việt, 简体中文, 日本語, العربية (hiển thị từ phải sang trái) — lần đầu tự theo ngôn ngữ trình duyệt của bạn; thêm ngôn ngữ chỉ cần một file.
- 🔖 **Lưu bài đăng từ điện thoại**: chia sẻ bài Instagram, Facebook, TikTok hoặc Threads tới NoteFlare từ trang chia sẻ của iPhone, bài sẽ nằm trong thư mục **Posts** ([cách cài](docs/SHORTCUT.md), tiếng Anh).
- 🔌 **Tự xây client riêng**: token truy cập, API `/api/v1` ổn định có spec OpenAPI, SDK TypeScript, CLI và MCP server cho công cụ AI.

> [!TIP]
> **NoteFlare dành cho ai?** Cho người muốn sự đơn giản của Google Keep trên hạ tầng do chính mình sở hữu, và chấp nhận để hạ tầng đó đọc được ghi chú của mình.
> Phù hợp với cá nhân và nhóm nhỏ (Cloudflare Access miễn phí tới 50 người).

## 🪧 Ảnh chụp

<table>
  <tr>
    <td width="50%"><img src="docs/notes-light.png" alt="Lưới ghi chú, giao diện sáng" /></td>
    <td width="50%"><img src="docs/notes-dark.png" alt="Lưới ghi chú, giao diện tối" /></td>
  </tr>
  <tr>
    <td><img src="docs/editor.png" alt="Sửa một ghi chú" /></td>
    <td><img src="docs/import.png" alt="Thả thư mục Markdown để nhập" /></td>
  </tr>
</table>

<p align="center">
  <img src="docs/mobile.png" width="280" alt="NoteFlare trên điện thoại" />
  &nbsp;
  <img src="docs/offline-mobile.png" width="280" alt="Sửa ghi chú khi offline trên điện thoại: header báo một thay đổi chưa đồng bộ" />
</p>

## 🚀 Bắt đầu

Bạn cần một tài khoản Cloudflare và một tài khoản GitHub, đều miễn phí. Không cần biết lập trình, mất khoảng 10 phút.

1. **[Triển khai bằng một cú nhấp](https://noteflare.homielab.com/vi/start/deploy/)**: bấm **Deploy to Cloudflare** ở trên, nhập email của bạn và chờ build xong.
2. **[Cài đặt đăng nhập](https://noteflare.homielab.com/vi/start/access/)**: mở link NoteFlare mới của bạn và dán một API token Cloudflare dùng một lần. NoteFlare tự thêm lớp đăng nhập Cloudflare Access để chỉ email của bạn mở được.
3. **Mở ghi chú của bạn**: đăng nhập bằng mã Cloudflare gửi qua email. Không có passphrase nào phải đặt; ghi chú mở ra ngay.

Thích dùng terminal, hoặc muốn nhờ AI agent làm giúp? Xem [Triển khai bằng dòng lệnh](https://noteflare.homielab.com/vi/start/command-line/):

```bash
bun install
bunx wrangler login
bun run deploy   # build → deploy Worker (tạo D1) → chạy migration
```

Cập nhật về sau chỉ cần một cú nhấp: [Cập nhật phiên bản mới](https://noteflare.homielab.com/vi/start/update/). Ghi chú và cài đặt của bạn được giữ nguyên, nhưng hãy đọc [nhật ký thay đổi](CHANGELOG.md) để xem mục nào đánh dấu **Breaking** trước, và xem cảnh báo ở đầu trang nếu bạn nâng cấp từ bản mã hoá. Gặp lỗi? Xem [Câu hỏi thường gặp](https://noteflare.homielab.com/vi/reference/faq/).

## 📖 Hướng dẫn

**[Tài liệu NoteFlare](https://noteflare.homielab.com/vi/)** được viết cho bản NoteFlare gốc, có mã hoá đầu-cuối. Bản fork này không có passphrase, màn hình khoá, mã khôi phục, mở khoá bằng passkey, sao lưu mã hoá hay liên kết chia sẻ, nên hãy bỏ qua các phần đó. Những hướng dẫn sau vẫn đúng:

| Hướng dẫn | Nội dung |
| --- | --- |
| [Nhập ghi chú](https://noteflare.homielab.com/vi/guides/import/) | Thư mục Markdown, vault Obsidian, Google Keep, Evernote, Simplenote, Standard Notes |
| [Cài lên điện thoại, dùng offline](https://noteflare.homielab.com/vi/guides/install-offline/) | Cài app, những gì dùng được khi offline, mẹo dùng Access trên điện thoại |
| [Đồng bộ giữa các thiết bị](https://noteflare.homielab.com/vi/guides/sync/) | Cách gộp chỉnh sửa từ hai thiết bị |
| [Tuỳ biến](https://noteflare.homielab.com/vi/guides/customize/) | Sửa file nào để đổi ngôn ngữ, thời gian và hơn thế |
| [Hạn mức miễn phí](https://noteflare.homielab.com/vi/reference/free-tier/) | Cách NoteFlare nằm gọn trong gói Free của Cloudflare |
| [Checklist bảo mật](SECURITY.md#hardening-checklist-for-your-deployment) | Siết chặt bản triển khai của bạn (tiếng Anh) |

## 📤 Xuất

**Tài khoản → Xuất…** tải về một file `.zip` Markdown: mỗi ghi chú là một file `.md` đọc được, có frontmatter, kèm ảnh đính kèm. Nhập lại vào NoteFlare được, hoặc mở bằng bất kỳ trình soạn Markdown nào. File không có mật khẩu bảo vệ, hãy cất ở nơi an toàn.

## 🖼️ Ảnh và file

Ghi chú có thể kèm ảnh và file khác. Tính năng này mặc định tắt vì cần một bucket R2, và R2 yêu cầu phương thức thanh toán dù có 10 GB miễn phí.

Để bật, bỏ dấu chú thích ở dòng `r2_buckets` trong `wrangler.jsonc` rồi deploy; bucket được tạo tự động. Khi đó nút **Thêm ảnh** hiện trong trình soạn, và bạn cũng có thể dán hoặc thả ảnh vào ghi chú.

- File đính kèm được lưu dạng object thường trong bucket R2 của bạn, cạnh Worker phục vụ chúng. Chỉ chủ sở hữu mới tải được.
- PNG, JPEG, GIF, WebP và AVIF hiện ngay trong ghi chú; file khác chỉ để tải về. Mỗi file tối đa 10 MB.
- Xoá vĩnh viễn một ghi chú cũng xoá những file đính kèm chỉ ghi chú đó dùng. Ghi chú bị dọn khỏi thùng rác sau 30 ngày thì file vẫn nằm lại trong bucket.
- Lần đầu mỗi thiết bị hiển thị một file đính kèm cần có mạng.

## 🔌 Tích hợp và API

Kết nối script, plugin cho editor, extension trình duyệt hay ứng dụng của riêng bạn. Tạo token ở **Tài khoản → Tích hợp** (chỉ đọc hoặc đọc và ghi, có hạn dùng), rồi:

```ts
import { NoteFlareClient } from '@noteflare/client'

const nf = new NoteFlareClient({ url: 'https://notes.example.com', token: 'nf_…' })
await nf.create({ title: 'Từ script của tôi', body: '- [ ] chạy rồi' })
```

```bash
echo "- [ ] Mang áo khoác" | noteflare append "trip"      # CLI trong packages/cli
noteflare search "cà phê và giấc ngủ"                     # tìm ghi chú theo ý nghĩa
noteflare export ./backup                                 # Markdown nhập lại được
noteflare mcp                                             # MCP server cho Claude, Cursor và công cụ AI khác
```

Token đọc và ghi trực tiếp ghi chú của bạn, nên hãy giữ như mật khẩu. **[Hướng dẫn API](docs/API.md)** (tiếng Anh) mô tả các endpoint, đồng bộ, xử lý xung đột và cấu hình Cloudflare Access cho `/api/v1`, kèm ví dụ JSON thuần — để viết client bằng bất kỳ ngôn ngữ nào. Spec OpenAPI có tại `/api/v1/openapi.json`.

Muốn lưu bài đăng Instagram, Facebook, TikTok hay Threads từ iPhone? Xem [hướng dẫn Shortcut](docs/SHORTCUT.md) (tiếng Anh).

## 🔐 Ghi chú được bảo vệ thế nào

Không bằng mã hoá: máy chủ lưu ghi chú dạng văn bản thường.

- Đăng nhập do Cloudflare Access lo. Worker tự kiểm tra JWT của Access (chữ ký, issuer, audience) thay vì tin header, và mọi truy vấn đều giới hạn theo email đang đăng nhập.
- Token API chỉ được lưu dưới dạng hash SHA-256, và chỉ dùng được trên `/api/v1`.
- Ảnh được phục vụ với loại ảnh cố định, `nosniff` và CSP chặt; file khác chỉ được phục vụ dạng tải về.
- Tìm kiếm theo ý nghĩa gửi tiêu đề và nội dung mỗi ghi chú (4.000 ký tự đầu) tới Cloudflare Workers AI và lưu vector kết quả trong D1. Xoá binding `ai` khỏi `wrangler.jsonc` để tắt.
- Bản offline trên máy là văn bản thường. Đăng xuất sẽ xoá nó. Không có màn hình khoá hay tự khoá khi rảnh.
- CSP chặt nằm trong `public/_headers`; TanStack Markdown escape HTML thô và bỏ URL thực thi được theo mặc định.

[SECURITY.md](SECURITY.md) liệt kê những gì máy chủ và Cloudflare thấy được, và token làm được gì.

## 🧱 Công nghệ

Cloudflare Workers (Static Assets, Cron Triggers, Durable Objects) · D1 · Workers AI (tìm theo ý nghĩa) · R2 (tuỳ chọn) · Cloudflare Access + jose · Hono · React 19 · Tailwind CSS 4 · shadcn/ui · View Transitions API · TanStack Markdown + TanStack Highlight · Service Worker + IndexedDB (idb)

## 🚗 Lộ trình

Rất hoan nghênh đóng góp. Đọc [CONTRIBUTING.md](CONTRIBUTING.md), và mở issue để bàn trước những thay đổi lớn.

- [x] Markdown với checklist tick được
- [x] Nhãn, ghim, lưu trữ, thùng rác tự dọn
- [x] View Transitions
- [x] Giao diện tiếng Anh, Tây Ban Nha, Pháp, Đức, Bồ Đào Nha (Brasil), tiếng Việt, Trung, Nhật và Ả Rập
- [x] Kéo thả để nhập Markdown
- [x] Cài như app, dùng được khi offline
- [x] Tự động gộp 3 chiều giữa các thiết bị
- [x] API công khai, token truy cập, SDK TypeScript và CLI
- [x] Xuất từ web app
- [x] Đính kèm ảnh và file trên R2
- [x] Nhập từ Google Keep, Evernote, Simplenote và Standard Notes
- [x] Tô màu code bằng TanStack Highlight
- [x] Thư mục và danh sách theo thời gian kiểu Ghi chú trên iPhone
- [x] Lưu bài đăng mạng xã hội bằng iOS Shortcut
- [x] Tìm kiếm theo ý nghĩa bằng Workers AI

## 🙋 Hỏi đáp

**Cloudflare có đọc được ghi chú không?** Có. Ghi chú được lưu dạng văn bản thường trong D1 và file đính kèm là object thường trong R2, nên Cloudflare, Worker của bạn và bất kỳ ai truy cập được tài khoản Cloudflare của bạn đều đọc được. Nhờ vậy máy chủ mới tìm kiếm được. Với tìm kiếm theo ý nghĩa, văn bản mỗi ghi chú còn được gửi tới Cloudflare Workers AI để tạo vector; không có binding `ai` trong `wrangler.jsonc` thì không gửi gì.

**Tôi có thể viết script hay app riêng không?** Được. Xem [Tích hợp và API](#-tích-hợp-và-api): token, SDK TypeScript, CLI và một API JSON có tài liệu cho các ngôn ngữ khác.

**Có thật sự miễn phí?** Có, trên gói Free của Cloudflare. Không có dịch vụ trả phí nào trong hệ thống. Xem [hạn mức miễn phí](https://noteflare.homielab.com/vi/reference/free-tier/).

**Có app điện thoại không?** NoteFlare cài từ trình duyệt như một app và dùng được khi offline. Không có bản trên App Store.

**Sửa cùng một ghi chú trên điện thoại và laptop thì sao?** Thay đổi ở các dòng khác nhau được gộp tự động. Nếu hai máy sửa cùng một dòng khác nhau, bạn có cả hai bản: bản của máy kia trong ghi chú, bản của bạn trong "conflict copy" ngay bên cạnh.

**Sao dùng Cloudflare Access thay vì đăng nhập bằng mật khẩu?** Access lo đăng nhập, MFA và phiên làm việc ngay tại edge, miễn phí, nên app không phải tự viết phần xác thực.

**Mang vault Obsidian sang được không?** Được — thả cả thư mục vault. Tags trong frontmatter và thư mục con thành nhãn, `.obsidian/` được bỏ qua. Wiki-link và embed giữ nguyên dạng chữ.

Thêm câu trả lời, gồm cả cách xử lý lỗi khi cài đặt, trong [trang Hỏi đáp](https://noteflare.homielab.com/vi/reference/faq/).

## 📚 Tài liệu

| Tài liệu | Dành cho |
| --- | --- |
| [Tài liệu NoteFlare](https://noteflare.homielab.com/vi/) | Triển khai, sử dụng, cập nhật và tuỳ biến NoteFlare gốc |
| [Hướng dẫn API](docs/API.md) | Viết script và ứng dụng dùng `/api/v1`, SDK và CLI (tiếng Anh) |
| [iPhone Shortcut](docs/SHORTCUT.md) | Lưu bài đăng mạng xã hội vào NoteFlare từ trang chia sẻ của iOS (tiếng Anh) |
| [Kiến trúc](docs/ARCHITECTURE.md) | Worker, D1, tìm kiếm và đồng bộ offline phối hợp ra sao (tiếng Anh) |
| [Bảo mật](SECURITY.md) | Mô hình đe doạ, máy chủ thấy được gì, cách báo lỗ hổng (tiếng Anh) |
| [Đóng góp](CONTRIBUTING.md) | Cài đặt môi trường, chạy test, checklist khi gửi pull request (tiếng Anh) |
| [Nhật ký thay đổi](CHANGELOG.md) | Thay đổi qua từng phiên bản (tiếng Anh) |

## 📄 Giấy phép

[MIT](LICENSE). NoteFlare là dự án độc lập, không liên kết với Cloudflare hay Google. Bảng màu cam là lời chào tới nền tảng mà nó chạy trên đó; logo là thiết kế riêng, không dùng nhãn hiệu của Cloudflare.

## ⭐ Ủng hộ

NoteFlare miễn phí, không quảng cáo, không theo dõi, và sẽ luôn như vậy. Nếu nó giữ ghi chú của bạn an toàn:

- **Gắn sao cho repo** để người khác tìm thấy dự án.
- **[Mời mình một ly cà phê trên Ko-fi](https://ko-fi.com/homielab)** để có thêm thời gian phát triển.
- **Cho mình biết bạn đã triển khai** trong [Discussions](https://github.com/homielab/noteflare/discussions). Không có telemetry nên đó là cách duy nhất để biết nó chạy tốt.

[![Ủng hộ NoteFlare trên Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/homielab)
