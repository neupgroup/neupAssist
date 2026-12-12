"use client";

import { Children, cloneElement, createContext, isValidElement, useContext, useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@neup/core/utils";

type CardGroupContextValue = {
  reportHeight: (id: string, height: number) => void;
  positions: Map<string, "first" | "middle" | "last" | "standalone">;
};

const CardGroupContext = createContext<CardGroupContextValue | null>(null);

/** Arranges child cards as one segmented group and detaches cards expanded past twice their original height. */
export function CardGroup({ children, className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const [heights, setHeights] = useState<Map<string, { initial: number; current: number }>>(() => new Map());
  const reportHeight = (id: string, height: number) => setHeights((current) => {
    const prior = current.get(id);
    if (prior?.current === height) return current;
    const next = new Map(current);
    next.set(id, { initial: prior?.initial ?? height, current: height });
    return next;
  });
  const childrenArray = Children.toArray(children);
  const childId = (child: ReactNode, index: number) => isValidElement<{ groupId?: string }>(child) ? child.props.groupId ?? (typeof child.key === "string" ? child.key : `card-${index}`) : `card-${index}`;
  const detached = childrenArray.map((child, index) => {
    const measurement = heights.get(childId(child, index));
    return Boolean(measurement && measurement.current > measurement.initial * 2);
  });
  const positions = new Map<string, "first" | "middle" | "last" | "standalone">();
  let groupStart = 0;
  const assignGroup = (end: number) => {
    for (let index = groupStart; index < end; index += 1) {
      const position = end - groupStart === 1 ? "standalone" : index === groupStart ? "first" : index === end - 1 ? "last" : "middle";
      positions.set(childId(childrenArray[index], index), position);
    }
  };
  detached.forEach((isDetached, index) => {
    if (!isDetached) return;
    assignGroup(index);
    positions.set(childId(childrenArray[index], index), "standalone");
    groupStart = index + 1;
  });
  assignGroup(childrenArray.length);

  return (
    <CardGroupContext.Provider value={{ reportHeight, positions }}>
      <div className={cn("flex w-full flex-col gap-1", className)} {...props}>
        {childrenArray.map((child, index) => {
          const id = childId(child, index);
          const item = isValidElement<{ groupId?: string }>(child) ? cloneElement(child, { groupId: id }) : child;
          return <div key={id} className={cn("transition-[margin] duration-[250ms] motion-reduce:transition-none", detached[index] && index > 0 && "mt-2", detached[index - 1] && !detached[index] && "mt-2")}>{item}</div>;
        })}
      </div>
    </CardGroupContext.Provider>
  );
}

/** Measures one card and applies the corner shape assigned by its parent group. */
export function CardGroupItem({ children, className, groupId, ...props }: HTMLAttributes<HTMLDivElement> & { children: ReactNode; groupId?: string }) {
  const context = useContext(CardGroupContext);
  const generatedId = useId();
  const idRef = useRef(groupId ?? generatedId);
  idRef.current = groupId ?? idRef.current;
  const elementRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = elementRef.current;
    if (!element || !context) return;
    const updateHeight = () => context.reportHeight(idRef.current, element.getBoundingClientRect().height);
    const observer = new ResizeObserver(updateHeight);
    observer.observe(element);
    updateHeight();
    return () => observer.disconnect();
  }, [context]);
  const position = context?.positions.get(idRef.current) ?? "standalone";
  const cornerClass = position === "first" ? "rounded-t-[24px] rounded-b-[6px]" : position === "middle" ? "rounded-[6px]" : position === "last" ? "rounded-t-[6px] rounded-b-[24px]" : "rounded-[24px]";
  return <div ref={elementRef} className={cn("w-full bg-card p-4 text-card-foreground transition-[border-radius] duration-[250ms] motion-reduce:transition-none", cornerClass, className)} {...props}>{children}</div>;
}
