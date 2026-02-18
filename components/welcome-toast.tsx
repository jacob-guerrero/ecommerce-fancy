"use client";

import { useEffect } from "react";
import { toast } from "sonner";

export function WelcomeToast() {
  useEffect(() => {
    // ignore if screen height is too small
    if (window.innerHeight < 650) return;
    if (!document.cookie.includes("welcome-toast=2")) {
      toast("� ¡Bienvenida a nuestra tienda!", {
        id: "welcome-toast",
        duration: Infinity,
        onDismiss: () => {
          document.cookie = "welcome-toast=2; max-age=31536000; path=/";
        },
        description: (
          <>
            Encuentra las mejores prendas y accesorios colombianos. Moda de
            calidad con envíos a todo el país.{" "}
            <a
              href="#"
              className="text-blue-600 hover:underline"
              target="_blank"
              rel="noopener noreferrer"
            >
              Visita Amperi Solutions
            </a>
            .
          </>
        ),
      });
    }
  }, []);

  return null;
}
