import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

// Đánh dấu route không cần đăng nhập (trang public, webhook Telegram...).
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ALLOW_PASSWORD_CHANGE_PENDING_KEY = 'allowPasswordChangePending';

// Bước 36: route vẫn dùng được khi tài khoản đang bị buộc đổi mật khẩu (`users.must_change_password`): chỉ /auth/me và
// /auth/change-password. Danh sách rõ ràng: mọi route khác bị JwtAuthGuard chặn 403 PASSWORD_CHANGE_REQUIRED.
export const AllowWhilePasswordChangeRequired = () => SetMetadata(ALLOW_PASSWORD_CHANGE_PENDING_KEY, true);
