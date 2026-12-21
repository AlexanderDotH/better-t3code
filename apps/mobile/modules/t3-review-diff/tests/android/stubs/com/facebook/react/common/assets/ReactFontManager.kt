package com.facebook.react.common.assets

import android.content.res.AssetManager
import android.graphics.Typeface

// The standalone viewport tests have no React Native runtime or bundled app fonts.
object ReactFontManager {
  fun getInstance() = this

  @Suppress("UNUSED_PARAMETER")
  fun getTypeface(family: String, style: Int, assets: AssetManager): Typeface =
    Typeface.create(family, style)
}
