import { getSiteSettings } from "../api/get-site-settings";
import { contactOf } from "../lib/contact";

// Thông tin liên lạc và bản đồ (F07). Đọc cấu hình công khai (có cache) nên đặt trong <Suspense>.
export async function ContactInfo() {
  const { address, phone, email, mapLink, mapQuery: query } = contactOf(await getSiteSettings());

  return (
    <div className="space-y-4">
      <dl className="space-y-2 text-sm">
        <div>
          <dt className="font-medium">Địa chỉ</dt>
          <dd className="opacity-90">{address}</dd>
        </div>
        <div>
          <dt className="font-medium">Điện thoại</dt>
          <dd className="opacity-90">{phone}</dd>
        </div>
        <div>
          <dt className="font-medium">Email</dt>
          <dd className="opacity-90">{email}</dd>
        </div>
      </dl>
      <iframe
        title="Bản đồ vị trí trường"
        src={`https://www.google.com/maps?q=${query}&output=embed`}
        loading="lazy"
        referrerPolicy="no-referrer-when-downgrade"
        className="h-64 w-full rounded-2xl bg-surface border border-border"
      />
      <a href={mapLink} target="_blank" rel="noopener noreferrer" className="inline-block text-sm text-navy underline">
        Mở bản đồ trong cửa sổ mới
      </a>
    </div>
  );
}
