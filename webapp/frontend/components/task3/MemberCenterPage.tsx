"use client";

import { MemberCenter } from "@/components/task3/MemberCenter";
import { useMemberState } from "@/lib/member-state";

/** `/account` route shell: fetches membership state and renders the user center (②c). */
export function MemberCenterPage() {
  const { me, resolved } = useMemberState();
  return <MemberCenter me={me} resolved={resolved} />;
}
