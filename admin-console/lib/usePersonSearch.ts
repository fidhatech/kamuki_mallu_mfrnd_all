"use client";

import { useEffect, useState } from "react";
import { api } from "./api";

/** Debounced lookup of users and creators by name or phone, for picking a person. */
export interface Person {
  id: string;
  name: string;
  phone: string | null;
  role: "user" | "creator";
}

export function usePersonSearch(q: string) {
  const [results, setResults] = useState<Person[]>([]);
  // The term the current results answer — "no matches" is only true once it equals the input.
  const [answered, setAnswered] = useState("");
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      const [users, creators] = await Promise.all([
        api.adminUsers({ q: term, limit: 5 }),
        api.adminCreators({ q: term, limit: 5 }),
      ]);
      setResults([
        ...(creators.data?.creators ?? []).map((c) => ({
          id: c.userId,
          name: c.displayName || c.name || "Unnamed creator",
          phone: c.phone,
          role: "creator" as const,
        })),
        ...(users.data?.users ?? []).map((u) => ({ id: u.id, name: u.name, phone: u.phone, role: "user" as const })),
      ]);
      setAnswered(term);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return { results, searched: answered === q.trim() };
}

