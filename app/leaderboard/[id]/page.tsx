"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import { ArrowLeft, Trophy, Play } from "lucide-react";
import Link from "next/link";
import { findItemDeeply } from "@/lib/layoutService";
import { createExamSlug } from "@/lib/slugUtils";
import { apiFetch } from "@/lib/apiClient";
import { useAuth } from "@/lib/useAuth";
import { getExamHistory, HistoryRecord } from "@/lib/historyService";
import { LeaderboardEntry } from "@/types";

export default function ExamSpecificLeaderboardPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { profile } = useAuth();

  const id = params?.id ? decodeURIComponent(String(params.id)) : "";
  const initialTitle = searchParams.get("title") || "Exam Leaderboard";

  const [topList, setTopList] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [examTitle, setExamTitle] = useState(initialTitle);
  const [resolvedExamId, setResolvedExamId] = useState(id);
  const [localHistory, setLocalHistory] = useState<HistoryRecord[]>([]);

  useEffect(() => {
    setLocalHistory(getExamHistory());
  }, []);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    async function loadLeaderboard() {
      setLoading(true);
      try {
        if (!id.startsWith("exam_") && !id.includes(":") && !id.includes("_batch_")) {
          const matchedItem = await findItemDeeply(id).catch(() => null);
          if (!cancelled && matchedItem) {
            setExamTitle(matchedItem.title);
            setResolvedExamId(matchedItem.command || matchedItem.id);
          }
        }

        const res = await apiFetch<{
          success: boolean;
          examId: string;
          topList: LeaderboardEntry[];
        }>(`/api/leaderboard?examId=${encodeURIComponent(id)}`);

        if (!cancelled) {
          setTopList(res.topList || []);
          if (res.examId) setResolvedExamId(res.examId);
        }
      } catch (err) {
        console.error("Exam leaderboard error:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadLeaderboard();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const myStickyRank = useMemo(() => {
    if (!profile) return null;

    const foundIdx = topList.findIndex((entry) => entry.userId === profile.uid);
    if (foundIdx !== -1) {
      const matched = topList[foundIdx];
      const rankNum = matched.rank > 0 ? matched.rank : foundIdx + 1;
      return {
        name: matched.name || profile.name || "Me",
        score: matched.score,
        rankLabel: `#${rankNum}`,
        subtitle: "এই পরীক্ষায় আপনার অবস্থান",
      };
    }

    const matchingAttempts = localHistory.filter(
      (h) =>
        (h.examId && (h.examId === resolvedExamId || h.examId === id)) ||
        (!h.examId && h.examTitle === examTitle)
    );
    const firstAttempt =
      matchingAttempts.length > 0
        ? matchingAttempts.reduce((oldest, cur) =>
            cur.timestamp < oldest.timestamp ? cur : oldest
          )
        : null;

    if (firstAttempt) {
      return {
        name: profile.name || "Me",
        score: firstAttempt.score,
        rankLabel: "100+",
        subtitle: "এই পরীক্ষায় আপনার অবস্থান",
      };
    }

    return {
      name: profile.name || "Me",
      score: 0,
      rankLabel: "-",
      subtitle: "র‍্যাংক পেতে এই পরীক্ষাটি দিন",
    };
  }, [profile, topList, localHistory, resolvedExamId, id, examTitle]);

  const getRankBadge = (rank: number) => {
    if (rank === 1) return { bg: "bg-amber-400 text-black", border: "border-amber-400/50", label: "🥇" };
    if (rank === 2) return { bg: "bg-gray-300 text-black", border: "border-gray-300/50", label: "🥈" };
    if (rank === 3) return { bg: "bg-amber-700 text-white", border: "border-amber-700/50", label: "🥉" };
    return { bg: "bg-white/10 text-gray-300", border: "border-transparent", label: `#${rank}` };
  };

  const cleanExamSlug = createExamSlug(examTitle, resolvedExamId, null);

  return (
    <div className="min-h-screen bg-[#0A0A0E] text-white flex flex-col items-center p-4 md:p-6 selection:bg-cyan-500 selection:text-black">
      <div className="w-full max-w-2xl pb-32">
        <div className="flex justify-between items-center mb-6 pb-4 border-b border-white/5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => router.back()}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <h1 className="font-extrabold text-base md:text-lg text-amber-400 flex items-center gap-2 line-clamp-1">
                <Trophy size={20} /> {examTitle}
              </h1>
              <p className="text-[11px] text-gray-400">এই পরীক্ষার সার্বিক মেধা তালিকা (Top Rankers)</p>
            </div>
          </div>

          <Link
            href={`/exam/${encodeURIComponent(cleanExamSlug)}?title=${encodeURIComponent(examTitle)}`}
            data-card-surface="custom"
            className="flex items-center gap-1.5 bg-cyan-500 hover:bg-cyan-400 text-black px-4 py-2 rounded-2xl text-xs font-black transition shadow-lg shadow-cyan-500/20"
          >
            <Play size={14} className="fill-black" /> পরীক্ষা দিন
          </Link>
        </div>

        {!loading && topList.length >= 3 && (
          <div className="grid grid-cols-3 gap-3 mb-8 items-end text-center">
            <div className="bg-[#121218] border border-gray-400/20 p-4 rounded-3xl flex flex-col items-center h-44 justify-end">
              <span className="text-2xl mb-1">🥈</span>
              <span className="font-bold text-xs text-gray-200 line-clamp-1">{topList[1].name}</span>
              <span className="text-xs font-black text-gray-400 mt-1">{topList[1].score.toFixed(1)} Pts</span>
              <span className="text-[10px] font-bold text-gray-500 uppercase mt-2">২য় স্থান</span>
            </div>

            <div className="bg-gradient-to-t from-amber-500/15 to-[#121218] border border-amber-400/40 p-4 rounded-3xl flex flex-col items-center h-52 justify-end shadow-2xl shadow-amber-500/10">
              <span className="text-3xl mb-1 animate-bounce">👑</span>
              <span className="font-extrabold text-sm text-amber-300 line-clamp-1">{topList[0].name}</span>
              <span className="text-sm font-black text-amber-400 mt-1">{topList[0].score.toFixed(1)} Pts</span>
              <span className="text-[10px] font-black text-black bg-amber-400 px-2 py-0.5 rounded-full uppercase mt-2">
                শীর্ষে
              </span>
            </div>

            <div className="bg-[#121218] border border-amber-700/20 p-4 rounded-3xl flex flex-col items-center h-40 justify-end">
              <span className="text-2xl mb-1">🥉</span>
              <span className="font-bold text-xs text-gray-200 line-clamp-1">{topList[2].name}</span>
              <span className="text-xs font-black text-amber-600 mt-1">{topList[2].score.toFixed(1)} Pts</span>
              <span className="text-[10px] font-bold text-gray-500 uppercase mt-2">৩য় স্থান</span>
            </div>
          </div>
        )}

        <div className="bg-[#121218] border border-white/10 rounded-3xl p-4 md:p-6 shadow-xl">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <div className="w-10 h-10 border-4 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
              <p className="text-xs text-gray-400">মেধা তালিকা লোড হচ্ছে...</p>
            </div>
          ) : topList.length > 0 ? (
            <div className="flex flex-col gap-2">
              {topList.map((user, idx) => {
                const rankVal = user.rank || idx + 1;
                const badge = getRankBadge(rankVal);
                return (
                  <div
                    key={user.userId || idx}
                    className={`flex items-center justify-between p-3.5 rounded-2xl border transition ${
                      idx < 3 ? "bg-white/5 " + badge.border : "bg-white/[0.02] border-white/5"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center font-black ${
                          rankVal >= 100 ? "text-[10px]" : "text-xs"
                        } ${badge.bg}`}
                      >
                        {badge.label}
                      </span>
                      <span className="font-bold text-sm text-white">{user.name}</span>
                    </div>
                    <span className="font-black text-sm text-cyan-400">{user.score.toFixed(1)} Pts</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-12 text-gray-500 text-xs">
              <p>এই পরীক্ষায় এখনো কোনো মেধা তালিকা তৈরি হয়নি।</p>
            </div>
          )}
        </div>
      </div>

      {myStickyRank && (
        <div className="fixed bottom-20 lg:bottom-4 left-4 right-4 max-w-2xl mx-auto z-30">
          <div className="bg-[#161620]/95 backdrop-blur-md border border-cyan-500/50 rounded-2xl p-3.5 shadow-2xl flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span
                data-card-surface="custom"
                className={`w-9 h-9 rounded-xl bg-cyan-500 text-black font-black flex items-center justify-center ${
                  myStickyRank.rankLabel.length >= 3 ? "text-[11px]" : "text-xs"
                }`}
              >
                {myStickyRank.rankLabel}
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-white">{myStickyRank.name}</span>
                  <span className="text-[9px] font-black bg-cyan-500/20 text-cyan-300 px-1.5 py-0.5 rounded">
                    YOU
                  </span>
                </div>
                <span className="text-[10px] text-gray-400">{myStickyRank.subtitle}</span>
              </div>
            </div>
            <span className="font-black text-sm text-cyan-400">{myStickyRank.score.toFixed(1)} Pts</span>
          </div>
        </div>
      )}
    </div>
  );
}