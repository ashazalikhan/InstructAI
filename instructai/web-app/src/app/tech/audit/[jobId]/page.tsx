"use client";

import { use } from "react";
import { useRouter } from "next/navigation";
import { CallScreen } from "@/src/components/call-screen";
import { createClient } from "@/src/utils/supabase/client";

export default function TechnicianCallPage({ params }: { params: Promise<{ jobId: string }> }) {
  const router = useRouter();
  const { jobId } = use(params);

  const leave = (notice?: string) => {
    if (notice) alert(notice);
    router.push("/tech/queue");
  };

  const complete = async () => {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from("jobs")
      .update({ status: "Completed" })
      .eq("id", jobId)
      .eq("assigned_tech_id", userData.user?.id ?? "")
      .select();

    if (error || !data?.length) {
      console.error("Error completing the job:", error?.message ?? "no rows updated");
      alert("Something went wrong. Please try again.");
      return;
    }
    router.refresh();
    leave();
  };

  return <CallScreen label={`Job #${jobId.slice(0, 4).toUpperCase()}`} onEnd={leave} onComplete={complete} />;
}
