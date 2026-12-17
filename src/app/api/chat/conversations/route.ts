import { NextRequest, NextResponse } from "next/server";
import { chatSession } from "@/lib/chat/access";
import { getBusGroupNotice, getUserConversations } from "@/lib/chat/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await chatSession(req);
    if ("error" in auth) return auth.error;
    const userId = auth.session.userId;
    const userRole = auth.liveRole;

    const conversations = await getUserConversations(userId, userRole);
    // "You now ride Bus 37, so you left Bus 44" (bus groups follow the current bus).
    const busNotice = ["student", "driver", "conductor"].includes(userRole) ? await getBusGroupNotice(userId).catch(() => null) : null;
    return NextResponse.json(
      { success: true, conversations, busNotice },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      }
    );
  } catch (error: any) {
    console.error("GET /api/chat/conversations error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return NextResponse.json(
    {
      success: false,
      error: "Channel creation is disabled. All CampusFleet transit channels are dynamically synchronized with institutional records.",
    },
    { status: 403 }
  );
}

export async function PATCH(req: NextRequest) {
  return NextResponse.json(
    {
      success: false,
      error: "Channel modification is disabled. All CampusFleet transit channels are dynamically synchronized.",
    },
    { status: 403 }
  );
}

export async function DELETE(req: NextRequest) {
  return NextResponse.json(
    {
      success: false,
      error: "Channel deletion is disabled. All CampusFleet transit channels are automated institutional groups.",
    },
    { status: 403 }
  );
}
