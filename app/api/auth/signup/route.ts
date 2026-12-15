export const dynamic = 'force-dynamic';
import { NextResponse } from "next/server";
import { createUser, findUserByEmail } from "@/lib/fileAuth";

export async function POST(req: Request) {
  try {
    const { name, email, password } = await req.json();

    // Validation
    if (!name || !email || !password) {
      return NextResponse.json(
        { error: "All fields are required" },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters" },
        { status: 400 }
      );
    }

    // Check if user exists
    const existingUser = await findUserByEmail(email);
    if (existingUser) {
      // Accounts created by a Shopify install (or Google) have no password yet.
      if (!existingUser.password) {
        return NextResponse.json(
          {
            error:
              "You already have a DorZa account for this email (created when you installed DorZa from Shopify). Open DorZa from your Shopify admin (Apps → DorZa) to sign in automatically, or set a password.",
            code: "ACCOUNT_EXISTS_NO_PASSWORD",
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "An account with this email already exists. Please sign in instead.", code: "ACCOUNT_EXISTS" },
        { status: 409 }
      );
    }

    // Create user
    const user = await createUser(name, email, password);

    return NextResponse.json({
      success: true,
      message: "Account created successfully",
      user: { 
        id: user.id, 
        name: user.name, 
        email: user.email 
      }
    });
  } catch (error) {
    console.error("Signup error:", error);
    return NextResponse.json(
      { error: "Failed to create account" },
      { status: 500 }
    );
  }
}

