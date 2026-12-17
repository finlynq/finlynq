package com.finlynq.widgets

import android.content.Context
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * The widget's words in the app's language, which the app writes into the
 * snapshot (`language`, see mobile/src/lib/widgets/snapshot.ts) so the widgets
 * read like the app, not like the phone. A snapshot without it (an older app,
 * or no snapshot yet) falls back to the strings in res/values, which follow
 * the phone's language.
 */
internal class WidgetWords(private val context: Context, snapshot: JSONObject?) {
  private val language = snapshot?.optJSONObject("language")
  private val labels = language?.optJSONObject("labels")

  private fun label(key: String): String? = labels?.optString(key)?.takeIf { it.isNotEmpty() }

  fun text(key: String, res: Int): String = label(key) ?: context.getString(res)

  fun withAmount(key: String, res: Int, amount: String): String =
    label(key)?.replace("{amount}", amount) ?: context.getString(res, amount)

  /** "12 days left", "Last day". */
  fun daysLeft(days: Int): String {
    val list = language?.optJSONArray("daysLeft")
    if (list != null && days in 0 until list.length()) {
      list.optString(days).takeIf { it.isNotEmpty() }?.let { return it }
    }
    return if (days == 0) {
      context.getString(R.string.finlynq_widget_last_day)
    } else {
      context.resources.getQuantityString(R.plurals.finlynq_widget_days_left, days, days)
    }
  }

  /** "Updated 2h ago", or null while the figures are fresh. */
  fun updatedAgo(asOfMs: Long): String? {
    val hours = WidgetDates.staleHours(asOfMs) ?: return null
    val age = if (hours < 24) {
      label("ageHours")?.replace("{n}", hours.toString()) ?: "${hours}h"
    } else {
      label("ageDays")?.replace("{n}", (hours / 24).toString()) ?: "${hours / 24}d"
    }
    return label("updatedAgo")?.replace("{age}", age) ?: context.getString(R.string.finlynq_widget_updated_ago, age)
  }

  /**
   * Lays a widget out in the app's direction: right to left in Arabic and Urdu
   * even on a phone set to English. Without a language the phone's direction stands.
   */
  fun applyDirection(views: RemoteViews) {
    if (language == null) return
    val rtl = language.optBoolean("rtl", false)
    views.setInt(
      R.id.finlynq_root,
      "setLayoutDirection",
      if (rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR,
    )
  }
}
