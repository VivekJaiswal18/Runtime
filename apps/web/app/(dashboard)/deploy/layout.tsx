import React, {Suspense, ReactNode } from "react";
export default function DeployLoayout({ children }: Readonly<{children: ReactNode }>): React.JSX.Element{
    return(
            <Suspense fallback={<div>Loading deploy form...</div>}>
        <div className="flex justify-center items-center min-h-screen">
            {children}
            </div>
        </Suspense>
    )
}