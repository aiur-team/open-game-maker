local function cross(ax, ay, bx, by, cx, cy)
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
end

local function inside(a, b, c, p, sign)
  return sign * cross(a[1], a[2], b[1], b[2], p[1], p[2]) >= 0
    and sign * cross(b[1], b[2], c[1], c[2], p[1], p[2]) >= 0
    and sign * cross(c[1], c[2], a[1], a[2], p[1], p[2]) >= 0
end

return function(...)
  local input = { ... }
  if #input == 1 and type(input[1]) == 'table' then input = input[1] end
  if #input < 6 or #input % 2 ~= 0 then return {} end
  local points = {}
  for i = 1, #input, 2 do
    if type(input[i]) ~= 'number' or type(input[i + 1]) ~= 'number' then return {} end
    table.insert(points, { input[i], input[i + 1] })
  end
  local area = 0
  for i = 1, #points do
    local a, b = points[i], points[i % #points + 1]
    area = area + a[1] * b[2] - b[1] * a[2]
  end
  if area == 0 then return {} end
  local sign, result = area > 0 and 1 or -1, {}
  while #points > 3 do
    local clipped = false
    for i = 1, #points do
      local previous = (i - 2) % #points + 1
      local following = i % #points + 1
      local a, b, c = points[previous], points[i], points[following]
      if sign * cross(a[1], a[2], b[1], b[2], c[1], c[2]) > 0 then
        local empty = true
        for j, point in ipairs(points) do
          if j ~= previous and j ~= i and j ~= following and inside(a, b, c, point, sign) then empty = false; break end
        end
        if empty then
          table.insert(result, { a[1], a[2], b[1], b[2], c[1], c[2] })
          table.remove(points, i)
          clipped = true
          break
        end
      end
    end
    if not clipped then return {} end
  end
  table.insert(result, { points[1][1], points[1][2], points[2][1], points[2][2], points[3][1], points[3][2] })
  return result
end
