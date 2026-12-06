"use client";

import React, { useEffect, useState } from "react";
import { Minus, Plus, Sun } from "lucide-react";
import { Card, CardHeader, IconButton, Segmented, Select } from "@/components/ui";
import { useTheme } from "@/components/common/ThemeProvider";
import { useTranslation } from "@/components/common/LanguageProvider";
import { Divider, SettingRow } from "./SettingRow";

const FONT_OPTIONS = [
  { value: "system", label: "System Default" },
  { value: "inter, sans-serif", label: "Inter" },
  { value: "roboto, sans-serif", label: "Roboto" },
  { value: "'Open Sans', sans-serif", label: "Open Sans" },
  { value: "lato, sans-serif", label: "Lato" },
  { value: "poppins, sans-serif", label: "Poppins" },
  { value: "monospace", label: "Monospace" },
  { value: "serif", label: "Serif" },
];

type ThemeChoice = "light" | "dark" | "system";

/** Theme, language, font, navigation style and zoom. All device-local, as before. */
export function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const { primaryLanguage, setPrimaryLanguage, languageOptions, t } = useTranslation();
  const [navStyle, setNavStyle] = useState<"top" | "side">("top");
  const [zoomLevel, setZoomLevel] = useState(100);
  const [fontFamily, setFontFamily] = useState("system");

  useEffect(() => {
    const savedNav = localStorage.getItem("campusfleet_nav_style") as "top" | "side" | null;
    if (savedNav === "top" || savedNav === "side") {
      setNavStyle(savedNav);
    }
  }, []);

  const handleSetNavStyle = (style: "top" | "side") => {
    setNavStyle(style);
    localStorage.setItem("campusfleet_nav_style", style);
    window.dispatchEvent(new Event("campusfleet_nav_style_changed"));
  };

  const handleZoom = (direction: string) => {
    const newZoom = direction === "in" ? Math.min(zoomLevel + 10, 150) : Math.max(zoomLevel - 10, 80);
    setZoomLevel(newZoom);
    (document.documentElement.style as any).zoom = newZoom + "%";
  };

  return (
    <Card>
      <CardHeader title={t("appearance")} icon={<Sun className="w-5 h-5" />} />
      <div className="space-y-5">
        <SettingRow title={t("theme")} description={t("switchThemeDesc")}>
          <Segmented<ThemeChoice>
            label={t("theme")}
            value={theme as ThemeChoice}
            onChange={(v) => setTheme(v)}
            options={[
              { value: "light", label: t("light") },
              { value: "dark", label: t("dark") },
              { value: "system", label: t("system") },
            ]}
          />
        </SettingRow>

        <Divider />

        <SettingRow title={<label htmlFor="settings-language">{t("language")}</label>} description={t("chooseLangDesc")}>
          <Select
            id="settings-language"
            value={primaryLanguage}
            onChange={(e) => setPrimaryLanguage(e.target.value as any)}
            className="w-full sm:w-56"
          >
            {languageOptions.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.nativeName}
              </option>
            ))}
          </Select>
        </SettingRow>

        <Divider />

        <SettingRow title={<label htmlFor="settings-font">{t("fontFamily")}</label>} description={t("chooseFontDesc")}>
          <Select
            id="settings-font"
            value={fontFamily}
            onChange={(e) => {
              const value = e.target.value;
              setFontFamily(value);
              document.documentElement.style.fontFamily = value === "system" ? "" : value;
            }}
            className="w-full sm:w-56"
          >
            {FONT_OPTIONS.map((font) => (
              <option key={font.value} value={font.value}>
                {font.label}
              </option>
            ))}
          </Select>
        </SettingRow>

        <Divider />

        <SettingRow title={<label htmlFor="settings-nav">Navigation</label>} description="Choose between top navigation and side navigation">
          <Select
            id="settings-nav"
            value={navStyle}
            onChange={(e) => handleSetNavStyle(e.target.value as "top" | "side")}
            className="w-full sm:w-56"
          >
            <option value="top">Top Nav</option>
            <option value="side">Side Nav</option>
          </Select>
        </SettingRow>

        <Divider />

        <SettingRow title="Zoom level" description="Make everything smaller to fit more, or larger to read more easily">
          <div className="inline-flex items-center gap-2" role="group" aria-label="Zoom level">
            <IconButton variant="secondary" label="Zoom out" onClick={() => handleZoom("out")} disabled={zoomLevel <= 80} icon={<Minus className="w-4 h-4" />} />
            <span className="w-14 text-center text-sm font-semibold tabular-nums text-foreground" aria-live="polite">
              {zoomLevel}%
            </span>
            <IconButton variant="secondary" label="Zoom in" onClick={() => handleZoom("in")} disabled={zoomLevel >= 150} icon={<Plus className="w-4 h-4" />} />
          </div>
        </SettingRow>
      </div>
    </Card>
  );
}
