import React from "react";
import { BottomNavigation } from "./design/DesignSystem";

interface ScreenProps {
  children: React.ReactNode;
  withNav?: boolean;
  className?: string;
}

const Screen: React.FC<ScreenProps> = ({ children, withNav = false, className = "" }) => {
  return (
    <div className={`screen-shell${withNav ? " screen-shell--with-nav" : ""}`}>
      <main className={`screen-content${withNav ? " screen-content--with-nav" : ""}${className ? ` ${className}` : ""}`}>
        {children}
      </main>
      {withNav && <BottomNavigation />}
    </div>
  );
};

export default Screen;