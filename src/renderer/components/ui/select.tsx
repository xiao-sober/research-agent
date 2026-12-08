import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import type { ComponentProps } from 'react'

// shadcn/ui's Radix Select anatomy, styled with the workspace's CSS tokens.
export const Select = SelectPrimitive.Root
export const SelectValue = SelectPrimitive.Value

export function SelectTrigger({ children, ...props }: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return <SelectPrimitive.Trigger data-slot="select-trigger" {...props}>
    {children}
    <SelectPrimitive.Icon asChild><ChevronDown size={13} aria-hidden="true" /></SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
}

export function SelectContent({ children, ...props }: ComponentProps<typeof SelectPrimitive.Content>) {
  return <SelectPrimitive.Portal>
    <SelectPrimitive.Content data-slot="select-content" position="popper" align="start" sideOffset={7} collisionPadding={10} {...props}>
      <SelectPrimitive.ScrollUpButton data-slot="select-scroll"><ChevronUp size={15} /></SelectPrimitive.ScrollUpButton>
      <SelectPrimitive.Viewport data-slot="select-viewport">{children}</SelectPrimitive.Viewport>
      <SelectPrimitive.ScrollDownButton data-slot="select-scroll"><ChevronDown size={15} /></SelectPrimitive.ScrollDownButton>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
}

export function SelectItem({ children, ...props }: ComponentProps<typeof SelectPrimitive.Item>) {
  return <SelectPrimitive.Item data-slot="select-item" {...props}>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    <SelectPrimitive.ItemIndicator data-slot="select-indicator"><Check size={15} /></SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>
}
