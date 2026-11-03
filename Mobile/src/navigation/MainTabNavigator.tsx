// src/navigation/MainTabNavigator.tsx
import React, { useEffect, useState } from "react";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { Platform, View, StyleSheet } from "react-native";
import { colors, brand } from "../theme";

import DiscoverScreen from "../screens/main/DiscoverScreen";
import MatchesScreen from "../screens/main/MatchesScreen";
import FeedScreen from "../screens/main/FeedScreen";
import NotificationsScreen from "../screens/main/NotificationsScreen";
import ProfileScreen from "../screens/main/ProfileScreen";
import { getUnreadCount } from "../api/notifications";

const Tab = createBottomTabNavigator();

export default function MainTabNavigator() {
  // Truthful tab badge: fetched once from the server's indexed unread-count query on mount.
  // Replaces the hardcoded `3`. The Notifications screen also writes this option after its own
  // mutations (navigation.setOptions), so both writers stay truthful; last writer wins, neither
  // fabricates. 0 -> undefined hides the badge.
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let alive = true;
    getUnreadCount()
      .then(({ count }) => {
        if (alive) setUnread(count);
      })
      .catch(() => {}); // blip -> keep 0/hidden, never a wrong number
    return () => {
      alive = false;
    };
  }, []);

  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: brand.to,
        tabBarInactiveTintColor: colors.subtext,
        tabBarStyle: {
          backgroundColor: "#ffffff",
          borderTopColor: colors.inputBorder,
          borderTopWidth: 1,
          height: Platform.OS === "ios" ? 88 : 68,
          paddingBottom: Platform.OS === "ios" ? 28 : 10,
          paddingTop: 8,
          elevation: 8,
          shadowColor: "#000",
          shadowOpacity: 0.06,
          shadowOffset: { width: 0, height: -2 },
          shadowRadius: 8,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: "600",
        },
      }}
    >
      <Tab.Screen
        name="Discover"
        component={DiscoverScreen}
        options={{
          tabBarLabel: "Discover",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "flame" : "flame-outline"}
              size={size + 1}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="Matches"
        component={MatchesScreen}
        options={{
          tabBarLabel: "Matches",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "heart" : "heart-outline"}
              size={size + 1}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="Feed"
        component={FeedScreen}
        options={{
          tabBarLabel: "Feeds",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "newspaper" : "newspaper-outline"}
              size={size}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="Notifications"
        component={NotificationsScreen}
        options={{
          tabBarLabel: "Alerts",
          tabBarBadge: unread || undefined, // 0 -> hidden; otherwise the real count
          tabBarBadgeStyle: {
            backgroundColor: brand.to,
            fontSize: 9,
            fontWeight: "bold",
          },
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "notifications" : "notifications-outline"}
              size={size + 1}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          tabBarLabel: "Biodata",
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? "person" : "person-outline"}
              size={size}
              color={color}
            />
          ),
        }}
      />
    </Tab.Navigator>
  );
}
