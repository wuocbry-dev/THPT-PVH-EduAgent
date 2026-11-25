// Bộ component giao diện dùng chung (hệ thiết kế bước 31). Quy ước bo: thẻ/khung/hộp thoại rounded-2xl, nút/ô nhập
// rounded-xl, nhãn/chip/avatar rounded-full. Chỉ dùng token màu (globals.css), không viết cứng mã màu.
// Bố cục trang trong cổng: <PageHeader> (một h1 + đường dẫn vị trí) → các <Section>; dữ liệu đi qua <DataState>
// (đang tải / lỗi + Thử lại / rỗng có hướng dẫn); thao tác không hoàn tác được hỏi lại bằng useConfirm.
export { ActionTile, type ActionTileTone } from "./action-tile";
export { Alert, type AlertTone } from "./alert";
export { Badge, type BadgeTone } from "./badge";
export { Breadcrumbs, type Crumb } from "./breadcrumbs";
export { Button, buttonStyles, type ButtonProps, type ButtonSize, type ButtonVariant } from "./button";
export { Card, cardClass } from "./card";
export { chipStyles } from "./chip";
export { cn, hasUtility } from "./cn";
export { useConfirm, type ConfirmOptions } from "./confirm";
export { CoverImage } from "./cover-image";
export { DataState, ErrorState } from "./data-state";
export { DateInput, DateTimeInput, TimeInput } from "./date-input";
export { Dialog } from "./dialog";
export { ImageLightbox, type LightboxShot } from "./image-lightbox";
export { EmptyState } from "./empty-state";
export { Checkbox, errorClass, fieldClass, Input, Select, Textarea } from "./field";
export { FileInput } from "./file-input";
export { FormActions } from "./form-actions";
export { Field, type FieldControlProps } from "./form-field";
export { PageHeader } from "./page-header";
export { PasswordInput } from "./password-input";
export { usePrompt, type PromptOptions } from "./prompt";
export { AppProviders } from "./providers";
export { SafeMarkdown } from "./safe-markdown";
export { Section } from "./section";
export { Skeleton } from "./skeleton";
export { Switch } from "./switch";
export { Table } from "./table";
export { Tabs, type TabItem } from "./tabs";
export { ThemeToggle } from "./theme-toggle";
export { useToast } from "./toast";
