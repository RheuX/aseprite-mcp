return function(sprite, frame_number)
  -- RGB preserves the distinction between transparent pixels and opaque indexed backgrounds.
  local image = Image(ImageSpec{ width = sprite.width, height = sprite.height, colorMode = ColorMode.RGB })
  image:clear()
  image:drawSprite(sprite, frame_number)
  return image
end
