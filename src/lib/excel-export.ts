import * as XLSX from "xlsx";
import type { FieldSection, FormValue, Submission } from "@/types/mom";

export interface ExcelExportOptions {
  filename: string;
  scopeLabel?: string;
}

function formatAttendanceRate(present: number, expected: number): string {
  if (expected <= 0) return "0.0%";
  return `${((present / expected) * 100).toFixed(1)}%`;
}

function compareDesc(a: string, b: string): number {
  return b.localeCompare(a);
}

function compareAsc(a: string, b: string): number {
  return a.localeCompare(b);
}

function formatFieldValue(val: FormValue | undefined): string {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.filter(Boolean).join(", ");
  return String(val).trim();
}

function extractSectionSummary(
  submission: Submission,
  section: FieldSection,
  excludeTypes: string[] = []
): string {
  const fields = submission.form_snapshot?.fields || [];
  const values = submission.form_snapshot?.values || {};
  const entries: string[] = [];

  for (const field of fields) {
    if (field.section !== section) continue;
    if (excludeTypes.includes(field.field_type)) continue;
    const formatted = formatFieldValue(values[field.field_key]);
    if (formatted) {
      entries.push(`${field.label}: ${formatted}`);
    }
  }

  return entries.join("; ");
}

function setColWidths(ws: XLSX.WorkSheet, widths: number[]): void {
  ws["!cols"] = widths.map((wch) => ({ wch }));
}

export function exportSubmissionsToExcel(
  submissions: Submission[],
  options: ExcelExportOptions
): void {
  const wb = XLSX.utils.book_new();
  const generatedAt = new Date().toISOString();
  const scopeLabel = options.scopeLabel || "All Filtered Days";

  // Sort submissions consistently: Exam Date desc, Session asc, Room asc
  const sortedSubmissions = [...submissions].sort((a, b) => {
    const dateCmp = compareDesc(a.exam_date || "", b.exam_date || "");
    if (dateCmp !== 0) return dateCmp;
    const sessCmp = compareAsc(a.session || "", b.session || "");
    if (sessCmp !== 0) return sessCmp;
    return compareAsc(a.room_name || "", b.room_name || "");
  });

  // Group by exam_date for Summary sheet
  const dayMap = new Map<
    string,
    {
      date: string;
      day: string;
      rooms: number;
      expected: number;
      present: number;
      absent: number;
    }
  >();

  let overallExpected = 0;
  let overallPresent = 0;
  let overallAbsent = 0;

  for (const s of sortedSubmissions) {
    const dateKey = s.exam_date || "Unknown Date";
    const expected = Number(s.expected_count) || 0;
    const present = Number(s.attendees_count) || 0;
    const absent = Number(s.absent_count) || 0;

    overallExpected += expected;
    overallPresent += present;
    overallAbsent += absent;

    const existing = dayMap.get(dateKey);
    if (existing) {
      existing.rooms += 1;
      existing.expected += expected;
      existing.present += present;
      existing.absent += absent;
      if (!existing.day && s.exam_day) existing.day = s.exam_day;
    } else {
      dayMap.set(dateKey, {
        date: dateKey,
        day: s.exam_day || "",
        rooms: 1,
        expected,
        present,
        absent,
      });
    }
  }

  const dayRows = Array.from(dayMap.values()).sort((a, b) =>
    compareDesc(a.date, b.date)
  );

  // Sheet 1: Summary
  const summaryAoa: (string | number)[][] = [
    ["Semester Exam MoM Report"],
    ["Scope", scopeLabel],
    ["Generated At", generatedAt],
    [],
    ["Overall Totals"],
    [
      "Total Days",
      "Total MoM PDFs",
      "Total Expected",
      "Total Present",
      "Total Absent",
      "Attendance Rate",
    ],
    [
      dayRows.length,
      sortedSubmissions.length,
      overallExpected,
      overallPresent,
      overallAbsent,
      formatAttendanceRate(overallPresent, overallExpected),
    ],
    [],
    ["Per-Day Breakdown"],
    [
      "Exam Date",
      "Day",
      "Rooms Submitted",
      "Expected",
      "Present",
      "Absent",
      "Attendance %",
    ],
    ...dayRows.map((d) => [
      d.date,
      d.day || "-",
      d.rooms,
      d.expected,
      d.present,
      d.absent,
      formatAttendanceRate(d.present, d.expected),
    ]),
  ];
  const summaryWs = XLSX.utils.aoa_to_sheet(summaryAoa);
  setColWidths(summaryWs, [18, 16, 18, 14, 14, 14, 16]);
  XLSX.utils.book_append_sheet(wb, summaryWs, "Summary");

  // Sheet 2: Absent Students
  const absentStudentRows: (string | number)[][] = [
    [
      "Exam Date",
      "Day",
      "Session",
      "Room",
      "Subjects",
      "Student No",
      "NIS",
      "Student Name",
      "Class",
      "Invigilator",
    ],
  ];

  // Sheet 3 aggregation map: Absent Student Tally
  const tallyMap = new Map<
    string,
    {
      nis: string;
      name: string;
      kelas: string;
      missedExams: string[];
    }
  >();

  for (const s of sortedSubmissions) {
    const absentees = [...(s.absent_students || [])].sort(
      (a, b) => (Number(a.student_no) || 0) - (Number(b.student_no) || 0)
    );
    const subjectsStr = (s.subjects || []).join(", ");

    for (const a of absentees) {
      absentStudentRows.push([
        s.exam_date || "",
        s.exam_day || "",
        s.session || "",
        s.room_name || "",
        subjectsStr,
        Number(a.student_no) || "",
        a.nis || "",
        a.name || "",
        a.kelas || "",
        s.invigilator_name || "",
      ]);

      const key =
        (a.nis || "").trim().toLowerCase() ||
        `${(a.name || "").trim().toLowerCase()}|${(a.kelas || "").trim().toLowerCase()}`;
      const examEntry = subjectsStr || "-";

      const existing = tallyMap.get(key);
      if (existing) {
        existing.missedExams.push(examEntry);
        if (!existing.nis && a.nis) existing.nis = a.nis;
        if (!existing.kelas && a.kelas) existing.kelas = a.kelas;
      } else {
        tallyMap.set(key, {
          nis: a.nis || "",
          name: a.name || "",
          kelas: a.kelas || "",
          missedExams: [examEntry],
        });
      }
    }
  }

  const absentWs = XLSX.utils.aoa_to_sheet(absentStudentRows);
  setColWidths(absentWs, [14, 12, 10, 28, 28, 12, 14, 28, 14, 24]);
  XLSX.utils.book_append_sheet(wb, absentWs, "Absent Students");

  // Sheet 3: Absent Student Tally
  const tallyEntries = Array.from(tallyMap.values()).sort((a, b) => {
    const countCmp = b.missedExams.length - a.missedExams.length;
    if (countCmp !== 0) return countCmp;
    return compareAsc(a.name, b.name);
  });

  const tallyAoa: (string | number)[][] = [
    ["NIS", "Student Name", "Class", "Total Exams Missed", "Missed Exams"],
    ...tallyEntries.map((t) => [
      t.nis,
      t.name,
      t.kelas,
      t.missedExams.length,
      t.missedExams.join(", "),
    ]),
  ];
  const tallyWs = XLSX.utils.aoa_to_sheet(tallyAoa);
  setColWidths(tallyWs, [16, 28, 14, 20, 64]);
  XLSX.utils.book_append_sheet(wb, tallyWs, "Absent Student Tally");

  // Sheet 4: Room Submissions
  const roomRows: (string | number)[][] = [
    [
      "Created At",
      "Exam Date",
      "Day",
      "Session",
      "Room",
      "Subjects",
      "Invigilator",
      "Email",
      "Expected",
      "Present",
      "Absent",
      "Absent Students",
      "Notes / Incidents",
      "Evaluation Summary",
      "PDF URL",
    ],
    ...sortedSubmissions.map((s) => [
      s.created_at || "",
      s.exam_date || "",
      s.exam_day || "",
      s.session || "",
      s.room_name || "",
      (s.subjects || []).join("; "),
      s.invigilator_name || "",
      s.invigilator_email || "",
      Number(s.expected_count) || 0,
      Number(s.attendees_count) || 0,
      Number(s.absent_count) || 0,
      (s.absent_students || [])
        .map((a) => `${a.name} (${a.kelas})`)
        .join("; "),
      extractSectionSummary(s, "notes_media", ["file_image"]),
      extractSectionSummary(s, "evaluation"),
      s.pdf_url || "",
    ]),
  ];
  const roomWs = XLSX.utils.aoa_to_sheet(roomRows);
  setColWidths(
    roomWs,
    [22, 14, 12, 10, 28, 28, 24, 26, 12, 12, 12, 40, 42, 42, 48]
  );
  XLSX.utils.book_append_sheet(wb, roomWs, "Room Submissions");

  XLSX.writeFile(wb, options.filename);
}
