// Lớp mỏng cho các form viết trước bước 29 (`className={inputClass}` trên <input>/<select>/<textarea> gốc). Bước 31 thay
// dần bằng Input/Select/Textarea/Button rồi xoá file này; code mới không dùng.
import { buttonStyles } from "./button";
import { errorClass, fieldClass } from "./field";

export const inputClass = fieldClass;
export const buttonClass = buttonStyles({ full: true });
export { errorClass };
