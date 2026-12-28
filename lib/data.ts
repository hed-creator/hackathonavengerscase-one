import source from "../MK_Family_menu_database.json";
import type { MenuDatabase } from "./types";
export const database = source as unknown as MenuDatabase;
export const menuItems = database.menu;
export const restaurants = database.restaurants;
export const deliveryRules = database.delivery;
