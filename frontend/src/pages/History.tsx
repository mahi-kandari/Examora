import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { User } from "firebase/auth";
import Screen from "../components/Screen";
import clayBell from "../assets/brand/clay-bell.webp";
import clayCalendar from "../assets/brand/clay-calendar.webp";
import {
  Button,
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  ExamCard,
  LoadingState,
  SegmentedSwitch,
  type SegmentedOption,
} from "../components/design/DesignSystem";
import { useAuth } from "../contexts/AuthContext";
import { useUserExams, type ExamDocument } from "../hooks/useUserExams";
import { deleteExam as deleteExamFromStore } from "../services/exam";
import {
  formatExamDate,
  getExamCentre,
  isExamCompleted,
  parseExamDate,
} from "../utils/examPresentation";

type SortMode = "date-asc" | "upload-desc" | "name-asc";

const sortOptions: SegmentedOption<SortMode>[] = [
  { value: "date-asc", label: "Date" },
  { value: "upload-desc", label: "Added" },
  { value: "name-asc", label: "A–Z" },
];

function isDateUnset(exam: ExamDocument): boolean {
  return !parseExamDate(exam.exam_date);
}

function ExamSection({
  title,
  exams,
  onOpen,
  onDelete,
  status,
}: {
  title: string;
  exams: ExamDocument[];
  onOpen: (exam: ExamDocument) => void;
  onDelete: (exam: ExamDocument) => void;
  status: "upcoming" | "completed";
}) {
  if (!exams.length) return null;

  return (
    <section className="examora-home-section" aria-label={title}>
      <h2 className="examora-section-heading">{title}</h2>
      <div className="examora-exam-list">
        {exams.map((exam) => (
          <ExamCard
            key={exam.id}
            title={exam.exam_title || "Exam"}
            dateLabel={formatExamDate(exam.exam_date)}
            centre={getExamCentre(exam)}
            status={status}
            statusLabel={status === "completed" ? "Completed" : "Upcoming"}
            onOpen={() => onOpen(exam)}
            onDelete={() => onDelete(exam)}
          />
        ))}
      </div>
    </section>
  );
}

const History: React.FC = () => {
  const { user } = useAuth() as { user: User | null };
  const navigate = useNavigate();
  const { exams, setExams, loading, error, retry } = useUserExams(user?.uid);
  const [sortMode, setSortMode] = useState<SortMode>("date-asc");
  const [deleteCandidate, setDeleteCandidate] = useState<ExamDocument | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const sortedExams = useMemo(() => [...exams].sort((a, b) => {
    if (sortMode === "upload-desc") {
      return (Date.parse(b.upload_timestamp || "") || 0)
        - (Date.parse(a.upload_timestamp || "") || 0);
    }
    if (sortMode === "name-asc") {
      return (a.exam_title || "").localeCompare(b.exam_title || "");
    }
    return (parseExamDate(a.exam_date)?.getTime() ?? Infinity)
      - (parseExamDate(b.exam_date)?.getTime() ?? Infinity);
  }), [exams, sortMode]);

  const undated = sortedExams.filter(isDateUnset);
  const upcoming = sortedExams.filter(
    (exam) => !isDateUnset(exam) && !isExamCompleted(exam.exam_date)
  );
  const completed = sortedExams.filter(
    (exam) => !isDateUnset(exam) && isExamCompleted(exam.exam_date)
  );

  const confirmDelete = async () => {
    if (!deleteCandidate) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteExamFromStore(deleteCandidate.id);
      setExams((current) => current.filter((exam) => exam.id !== deleteCandidate.id));
      setDeleteCandidate(null);
    } catch (cause) {
      console.error("Failed to delete exam:", cause);
      setDeleteError("We couldn't delete this exam. Your saved plan is unchanged; please try again.");
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <Screen withNav><LoadingState message="Loading your exams…" /></Screen>;
  }

  if (error) {
    return (
      <Screen withNav>
        <ErrorState
          title="Your exams haven't loaded"
          message="Check your connection, then try again. Your saved plans haven't been changed."
          onRetry={retry}
          retryLabel="Try again"
          illustration={<img className="examora-clay examora-clay--empty" src={clayBell} alt="" aria-hidden="true" />}
        />
      </Screen>
    );
  }

  return (
    <Screen withNav className="examora-history-page">
      <header className="examora-page-header">
        <div>
          <p className="examora-eyebrow">YOUR SCHEDULE</p>
          <h1>Your exams</h1>
        </div>
        <Button className="examora-header-action" onClick={() => navigate("/upload")}>
          <span aria-hidden="true">+</span> Add exam
        </Button>
      </header>

      {exams.length === 0 ? (
        <EmptyState
          title="No exams yet"
          message="Scan an admit card to add your first exam plan."
          illustration={<img className="examora-clay examora-clay--empty" src={clayCalendar} alt="" aria-hidden="true" />}
          action={<Button onClick={() => navigate("/upload")}>Scan an admit card</Button>}
        />
      ) : (
        <>
          <div className="examora-history-controls">
            <p>{exams.length} saved {exams.length === 1 ? "exam" : "exams"}</p>
            <SegmentedSwitch<SortMode>
              label="Sort exams"
              options={sortOptions}
              value={sortMode}
              onChange={setSortMode}
              className="examora-sort-switch"
            />
          </div>
          {undated.length > 0 && (
            <ExamSection
              title="Needs a date"
              exams={undated}
              status="upcoming"
              onOpen={(exam) => navigate(`/exams/${exam.id}`)}
              onDelete={setDeleteCandidate}
            />
          )}
          <ExamSection
            title="Upcoming"
            exams={upcoming}
            status="upcoming"
            onOpen={(exam) => navigate(`/exams/${exam.id}`)}
            onDelete={setDeleteCandidate}
          />
          <ExamSection
            title="Completed"
            exams={completed}
            status="completed"
            onOpen={(exam) => navigate(`/exams/${exam.id}`)}
            onDelete={setDeleteCandidate}
          />
        </>
      )}

      {deleteError && !deleteCandidate && (
        <p className="examora-inline-error" role="alert">{deleteError}</p>
      )}
      <ConfirmationDialog
        open={Boolean(deleteCandidate)}
        title="Delete this exam plan?"
        description={deleteError || "This removes the saved exam details from your account. This action can't be undone."}
        confirmLabel="Delete exam"
        destructive
        busy={deleting}
        onCancel={() => {
          if (!deleting) {
            setDeleteCandidate(null);
            setDeleteError(null);
          }
        }}
        onConfirm={confirmDelete}
      />
    </Screen>
  );
};

export default History;
