import React from "react";
import BottomNav from "./BottomNav";

interface ScreenProps {
  children: React.ReactNode;
  withNav?: boolean;
  className?: string;
}

const Screen: React.FC<ScreenProps> = ({ children, withNav = false, className = "" }) => {
  return (
    <div className="screen-shell min-h-screen w-full flex justify-center bg-app-gradient">
      <div
        className={`
          screen-content
          w-full 
          max-w-md 
          sm:max-w-lg 
          md:max-w-2xl 
          lg:max-w-4xl 
          mx-auto
          px-4 
          sm:px-6 
          pt-7
          sm:pt-10
          ${withNav ? "pb-36" : "pb-12"} 
          ${className}
        `}
      >
        {children}
      </div>

      {/* Bottom Navigation – fixed, only when withNav is true */}
      {withNav && <BottomNav />}
    </div>
  );
};

export default Screen;