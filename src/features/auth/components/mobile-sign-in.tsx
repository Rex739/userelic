"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { GoogleSignIn } from "./google-sign-in";

export function MobileSignIn() {
  return (
    <Sheet>
      <SheetTrigger asChild><Button className="mobile-get-started">Get started</Button></SheetTrigger>
      <SheetContent className="signin-drawer">
        <div className="drawer-handle" aria-hidden="true" />
        <SheetClose asChild><Button className="drawer-close" variant="outline" aria-label="Close sign in"><X size={20} /></Button></SheetClose>
        <span className="signin-eyebrow">WELCOME TO USERELIC</span>
        <SheetTitle className="signin-title">Let’s get started.</SheetTitle>
        <SheetDescription className="signin-description">Sign in or create an account to start exploring.</SheetDescription>
        <GoogleSignIn />
      </SheetContent>
    </Sheet>
  );
}
