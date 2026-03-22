import { ShoppingBag } from "lucide-react";

export const ProjectOverview = () => {
  return (
    <div className="flex flex-col items-center justify-end">
      <div className="flex items-center gap-3 mb-2">
        <ShoppingBag className="h-8 w-8 text-primary" />
        <h1 className="text-3xl font-semibold">Shopping Assistant</h1>
      </div>
      <p className="text-sm text-muted-foreground text-center max-w-md">
        Find products, negotiate prices, and checkout — all through conversation.
      </p>
    </div>
  );
};
