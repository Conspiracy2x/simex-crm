import {
  Anvil,
  Antenna,
  BrickWall,
  Building,
  Building2,
  Cable,
  CircleHelp,
  DraftingCompass,
  Factory,
  FlaskConical,
  Fuel,
  HardHat,
  Landmark,
  Settings,
  Ship,
  Shirt,
  Sprout,
  Truck,
  Warehouse,
  Zap,
} from "lucide-react";

export const COMPANY_CATEGORY_ICONS = {
  factory: Factory,
  anvil: Anvil,
  hard_hat: HardHat,
  buildings: Building2,
  machinery: Settings,
  ship: Ship,
  truck: Truck,
  landmark: Landmark,
  lightning: Zap,
  bricks: BrickWall,
  warehouse: Warehouse,
  drafting: DraftingCompass,
  fuel: Fuel,
  bridge: Cable,
  shirt: Shirt,
  flask: FlaskConical,
  sprout: Sprout,
  antenna: Antenna,
  building: Building,
} as const;

export type CompanyCategory = {
  id: string;
  organization_id: string;
  name: string;
  icon: keyof typeof COMPANY_CATEGORY_ICONS;
  display_order: number;
  active: boolean;
};

export const UNCATEGORIZED = "uncategorized";
export const categoryKey = (id?: string | null) => id ?? UNCATEGORIZED;
export const categoryIcon = (icon?: CompanyCategory["icon"]) =>
  icon ? (COMPANY_CATEGORY_ICONS[icon] ?? Building) : CircleHelp;
