import React, { useEffect, useState } from 'react';
import { ArrowLeft, Award, CheckCircle2, ClipboardList, Clock, KeyRound, Lock, Play, Plus, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { TestDetail, TestSummary } from '../types';

interface TestsViewProps {
  initialTestId?: string;
  isAdmin?: boolean;
  isBatchUnlocked?: boolean;
  onRequestUnlock?: () => void;
  onTestCompleted?: () => void;
  onAddTest?: () => void;
}

interface SubmissionResult {
  attempt: {
    id: string;
    score: number;
    total_marks: number;
    correct_count: number;
    wrong_count: number;
    time_taken_seconds: number;
    submitted_at: string;
  };
  breakdown: Array<{
    questionId: string;
    question: string;
    options: string[];
    chosenIndex: number;
    correctIndex: number;
    isCorrect: boolean;
    marks: number;
    explanation: string;
  }>;
  newCertificate: { title: string; certificate_code: string } | null;
}

export const TestsView: React.FC<TestsViewProps> = ({
  initialTestId,
  isAdmin = false,
  isBatchUnlocked = false,
  onRequestUnlock,
  onTestCompleted,
  onAddTest,
}) => {
  const hasAccess = isAdmin || isBatchUnlocked;
  const [tests, setTests] = useState<TestSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTest, setActiveTest] = useState<TestDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SubmissionResult | null>(null);

  const loadTests = async () => {
    if (!hasAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ tests: TestSummary[] }>('/api/tests');
      setTests(res.tests);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load tests.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTests();
  }, [hasAccess]);

  useEffect(() => {
    if (initialTestId && tests.length > 0 && !activeTest) {
      const exists = tests.some((t) => t.id === initialTestId);
      if (exists) startTest(initialTestId);
    }
  }, [initialTestId, tests]);

  useEffect(() => {
    if (!activeTest || result || secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          handleSubmitTest();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeTest, result, secondsLeft]);

  const startTest = async (testId: string) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setAnswers({});
    try {
      const res = await apiRequest<{ test: TestDetail }>(`/api/tests/${testId}`);
      setActiveTest(res.test);
      setSecondsLeft(res.test.duration_minutes * 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start test.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitTest = async () => {
    if (!activeTest || submitting) return;
    setSubmitting(true);
    try {
      const totalDuration = activeTest.duration_minutes * 60;
      const timeTakenSeconds = Math.max(1, totalDuration - secondsLeft);
      const res = await apiRequest<SubmissionResult>(`/api/tests/${activeTest.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers, timeTakenSeconds }),
      });
      setResult(res);
      await loadTests();
      onTestCompleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit test.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!hasAccess) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto space-y-3">
        <Lock className="w-9 h-9 text-amber-500 mx-auto" />
        <h4 className="font-display text-base font-bold text-[#0A192F]">Tests Locked</h4>
        <p className="text-xs text-slate-500">
          Enter your Prime Study Access Key to unlock and attempt all board tests.
        </p>
        <button
          type="button"
          onClick={() => onRequestUnlock?.()}
          className="min-h-[42px] px-5 rounded-xl bg-amber-400 text-[#0A192F] text-xs font-bold inline-flex items-center gap-1.5"
        >
          <KeyRound className="w-4 h-4" />
          <span>Purchase</span>
        </button>
      </div>
    );
  }

  if (loading && tests.length === 0 && !activeTest) {
    return (
      <div className="space-y-3">
        {[1, 2].map((n) => (
          <div key={n} className="h-28 rounded-2xl bg-slate-200/70 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl bg-red-50 border border-red-200 p-5 text-sm text-red-700">
        {error}
      </div>
    );
  }

  // Active Test Runner or Result Review
  if (activeTest) {
    const mins = Math.floor(secondsLeft / 60);
    const secs = secondsLeft % 60;

    return (
      <div className="space-y-5">
        <div className="bg-[#0A192F] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                setActiveTest(null);
                setResult(null);
              }}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-amber-400 font-semibold truncate">{activeTest.subject}</div>
              <h3 className="font-display text-base sm:text-lg font-bold truncate">{activeTest.title}</h3>
            </div>
          </div>

          {!result && (
            <div className="flex items-center gap-2 bg-[#112240] border border-amber-400/40 px-3.5 py-2 rounded-xl font-mono text-sm font-bold text-amber-400 tabular-nums shrink-0">
              <Clock className="w-4 h-4 shrink-0" />
              <span>
                {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
              </span>
            </div>
          )}
        </div>

        {result ? (
          <div className="space-y-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
              <div className="text-xs font-semibold text-amber-600">Test Evaluation Complete</div>
              <div className="mt-2 flex flex-wrap items-baseline gap-3 sm:gap-4">
                <div className="font-display text-2xl sm:text-3xl font-bold text-[#0A192F] tabular-nums">
                  {result.attempt.score} / {result.attempt.total_marks}
                </div>
                <div className="text-xs sm:text-sm text-slate-600 tabular-nums">
                  Correct: {result.attempt.correct_count} · Wrong: {result.attempt.wrong_count}
                </div>
              </div>

              {result.newCertificate && (
                <div className="mt-4 rounded-xl bg-amber-50 border border-amber-200 p-3.5 sm:p-4 flex items-center gap-3">
                  <Award className="w-6 h-6 text-amber-600 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#0A192F]">Merit Certificate Unlocked</div>
                    <div className="text-xs text-slate-600 break-words">
                      {result.newCertificate.title} ({result.newCertificate.certificate_code}) — View in Certificates.
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3">
              {result.breakdown.map((item, idx) => (
                <div key={item.questionId} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm font-semibold text-[#0A192F] min-w-0 break-words">
                      Q{idx + 1}. {item.question}
                    </div>
                    {item.isCorrect ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0">
                        <CheckCircle2 className="w-4 h-4" /> +{item.marks}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 shrink-0">
                        <XCircle className="w-4 h-4" /> 0
                      </span>
                    )}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2 text-xs">
                    {item.options.map((opt, optIdx) => {
                      const isCorrectOpt = optIdx === item.correctIndex;
                      const isChosenOpt = optIdx === item.chosenIndex;
                      return (
                        <div
                          key={optIdx}
                          className={`min-w-0 px-3 py-2 rounded-xl border break-words ${
                            isCorrectOpt
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold'
                              : isChosenOpt
                                ? 'bg-red-50 border-red-300 text-red-800'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          {opt}
                        </div>
                      );
                    })}
                  </div>
                  {item.explanation && (
                    <div className="text-xs text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-100 break-words">
                      <span className="font-semibold text-[#0A192F]">Explanation:</span> {item.explanation}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {activeTest.questions.map((q, idx) => (
              <div key={q.id} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="text-sm font-semibold text-[#0A192F] min-w-0 break-words">
                    Q{idx + 1}. {q.question}
                  </div>
                  <span className="text-xs text-slate-500 font-mono shrink-0 tabular-nums">{q.marks} Marks</span>
                </div>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {q.options.map((opt, optIdx) => {
                    const selected = answers[q.id] === optIdx;
                    return (
                      <button
                        key={optIdx}
                        type="button"
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: optIdx }))}
                        className={`min-w-0 w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition break-words ${
                          selected
                            ? 'bg-[#0A192F] text-white border-[#0A192F]'
                            : 'bg-slate-50 text-slate-800 border-slate-200 hover:border-[#0A192F]'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmitTest}
              className="w-full h-12 rounded-xl bg-[#0A192F] text-amber-400 font-semibold text-sm hover:bg-[#112240] transition disabled:opacity-50"
            >
              {submitting ? 'Submitting & Grading...' : 'Submit Test'}
            </button>
          </div>
        )}
      </div>
    );
  }

  // Unified Test List
  if (tests.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto">
        <ClipboardList className="w-8 h-8 text-slate-400 mx-auto" />
        <h4 className="font-display text-base font-bold text-[#0A192F] mt-2">No tests available yet</h4>
        <p className="text-xs text-slate-500 mt-1">Published tests will appear here once added.</p>
        {isAdmin && onAddTest && (
          <button
            type="button"
            onClick={onAddTest}
            className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0A192F] text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Add Test</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="grid md:grid-cols-2 gap-4">
      {tests.map((test) => (
        <div
          key={test.id}
          className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between gap-4 hover:border-[#0A192F]/40 transition"
        >
          <div className="min-w-0">
            <div className="text-xs text-amber-600 font-semibold break-words">
              {test.subject} · {test.question_count} Questions · {test.total_marks} Marks
            </div>
            <h4 className="font-display text-base font-bold text-[#0A192F] mt-1 break-words">{test.title}</h4>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed break-words">{test.description}</p>
            <div className="mt-3 text-xs text-slate-500 tabular-nums break-words">
              Duration: {test.duration_minutes} mins · Scheduled: {test.scheduled_date}
              {test.latest_score !== null && (
                <span className="text-emerald-700 font-semibold">
                  {' '}
                  · Best/Latest Score: {test.latest_score}/{test.total_marks}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => startTest(test.id)}
            className="w-full min-h-[44px] rounded-xl bg-[#0A192F] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#112240] transition"
          >
            <Play className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{test.attempt_count > 0 ? 'Re-Attempt Test' : 'Start Test'}</span>
          </button>
        </div>
      ))}
    </div>
  );
};
