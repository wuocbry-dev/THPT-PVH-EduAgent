"use client";

import { RESULT_LEVEL_NAMES, RESULT_LEVELS, type RankingRules, type ResultLevel } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Button, Checkbox, errorClass, ErrorState, Input, Select, Skeleton, Table, useToast } from "@/shared/ui";
import { getRanking, setRanking } from "../api/scores-api";

const LEARNING = ["TOT", "KHA", "DAT"] as const;
// Số thập phân kiểu Việt Nam ("6,5") hoặc kiểu máy ("6.5").
const num = (data: FormData, key: string) => Number(String(data.get(key) ?? "").replace(",", "."));
const dec = (v: number) => String(v).replace(".", ",");

// Ngưỡng xếp loại, môn nhận xét, rèn luyện cả năm, kết quả cuối năm, danh hiệu (khoá `scores.ranking`, bước 34).
// Tổng kết đã chốt giữ quy tắc lúc chốt; quy tắc mới chỉ áp cho kỳ chưa chốt.
export function RankingEditor() {
  const rules = useData(getRanking, undefined);
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const level = (prefix: string) => ({
      maxCommentFail: num(data, `${prefix}_fail`),
      minEvery: num(data, `${prefix}_every`),
      atLeastCount: num(data, `${prefix}_count`),
      atLeastMin: num(data, `${prefix}_min`),
    });
    const conductYear = Object.fromEntries(
      RESULT_LEVELS.map((hk2) => [hk2, Object.fromEntries(RESULT_LEVELS.map((hk1) => [hk1, String(data.get(`cy_${hk2}_${hk1}`)) as ResultLevel]))]),
    ) as RankingRules["conductYear"];
    const next: RankingRules = {
      comment: { regularCount: num(data, "c_regular"), requireAllPass: data.get("c_all") === "on" },
      learning: { TOT: level("TOT"), KHA: level("KHA"), DAT: level("DAT") },
      conductYear,
      maxAbsences: num(data, "absences"),
      retestBelow: num(data, "retest"),
      excellent: { count: num(data, "x_count"), min: num(data, "x_min") },
    };
    setError(null);
    try {
      await setRanking(next);
      rules.reload();
      toast.success("Đã lưu quy tắc xếp loại.");
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (rules.error) return <ErrorState message={rules.error} onRetry={rules.reload} />;
  if (!rules.data) return <Skeleton />;
  const r = rules.data;
  const field = (name: string, label: string, value: number, step = "1") => (
    <label className="space-y-1 text-sm">
      <span className="block">{label}</span>
      <Input name={name} inputMode={step === "1" ? "numeric" : "decimal"} defaultValue={step === "1" ? value : dec(value)} required className="w-24" />
    </label>
  );

  return (
    <form key={JSON.stringify(r)} onSubmit={onSubmit} className="space-y-5" aria-label="Quy tắc xếp loại và tổng kết">
      <Alert tone="info" className="max-w-4xl">
        {r.note}
      </Alert>
      <p className="text-sm">{r.isDefault ? "Đang dùng quy tắc mặc định." : "Đang dùng quy tắc đã chỉnh."} Tổng kết đã chốt giữ nguyên quy tắc lúc chốt.</p>

      <fieldset className="space-y-2">
        <legend className="font-medium">Môn đánh giá bằng nhận xét</legend>
        <div className="flex flex-wrap items-end gap-4">
          {field("c_regular", "Số lần đánh giá thường xuyên mỗi học kỳ", r.comment.regularCount)}
          <Checkbox
            name="c_all"
            defaultChecked={r.comment.requireAllPass}
            label="Đạt học kỳ khi mọi lần đánh giá đều Đạt"
            description="Bỏ chọn: chỉ cần đủ số lần và cuối kỳ Đạt. Cả năm theo kết quả học kỳ II."
          />
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-medium">Xếp loại kết quả học tập</legend>
        {LEARNING.map((l) => (
          <div key={l} className="flex flex-wrap items-end gap-3">
            <span className="w-16 pb-3 text-sm font-semibold">{RESULT_LEVEL_NAMES[l]}</span>
            {field(`${l}_fail`, "Môn nhận xét Chưa đạt tối đa", r.learning[l].maxCommentFail)}
            {field(`${l}_every`, "Mọi môn ĐTB từ", r.learning[l].minEvery, "0.1")}
            {field(`${l}_count`, "Có ít nhất (môn)", r.learning[l].atLeastCount)}
            {field(`${l}_min`, "môn có ĐTB từ", r.learning[l].atLeastMin, "0.1")}
          </div>
        ))}
        <p className="text-sm text-muted">Không đạt mức Đạt thì là Chưa đạt.</p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-medium">Rèn luyện cả năm (theo học kỳ II và học kỳ I)</legend>
        <Table dense label="Rèn luyện cả năm">
          <thead className="border-b border-border">
            <tr>
              <th className="px-2 py-2">Học kỳ II \ Học kỳ I</th>
              {RESULT_LEVELS.map((hk1) => (
                <th key={hk1} className="px-2 py-2">
                  {RESULT_LEVEL_NAMES[hk1]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {RESULT_LEVELS.map((hk2) => (
              <tr key={hk2}>
                <th className="px-2 py-1 text-left font-medium">{RESULT_LEVEL_NAMES[hk2]}</th>
                {RESULT_LEVELS.map((hk1) => (
                  <td key={hk1} className="px-2 py-1">
                    <Select
                      dense
                      name={`cy_${hk2}_${hk1}`}
                      aria-label={`Học kỳ II ${RESULT_LEVEL_NAMES[hk2]}, học kỳ I ${RESULT_LEVEL_NAMES[hk1]}`}
                      defaultValue={r.conductYear[hk2][hk1]}
                      className="w-28"
                    >
                      {RESULT_LEVELS.map((x) => (
                        <option key={x} value={x}>
                          {RESULT_LEVEL_NAMES[x]}
                        </option>
                      ))}
                    </Select>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-medium">Kết quả cuối năm và danh hiệu</legend>
        <div className="flex flex-wrap items-end gap-3">
          {field("absences", "Nghỉ tối đa cả năm (buổi, có phép + không phép)", r.maxAbsences)}
          {field("retest", "Kiểm tra lại môn có ĐTB cả năm dưới", r.retestBelow, "0.1")}
          {field("x_count", "Học sinh Xuất sắc: ít nhất (môn)", r.excellent.count)}
          {field("x_min", "môn có ĐTB cả năm từ", r.excellent.min, "0.1")}
        </div>
      </fieldset>

      {error && <p className={errorClass}>{error}</p>}
      <Button type="submit" variant="secondary" size="sm">
        Lưu quy tắc xếp loại
      </Button>
    </form>
  );
}
