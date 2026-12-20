# Optional render check with Shopify's Liquid gem, independent of Messaging.
require 'liquid'

template = Liquid::Template.parse(
  File.read(File.expand_path('../notifications/reminder.liquid', __dir__)),
  error_mode: :strict
)
now = Time.now.to_i
tag = "imenxmas26-702-2-#{now - 4}"
order = {'id' => 702, 'name' => '#EXAMPLE', 'cancelled' => false}
other = {'id' => 701, 'name' => '#UNRELATED'}
render = lambda do |tags, orders, shop_id = 123|
  html = template.render!({
    'shop' => {'id' => shop_id, 'url' => 'https://example.test'},
    'customer' => {'tags' => tags, 'orders' => orders},
    'unsubscribe_link' => 'UNSUBSCRIBE', 'open_tracking_block' => 'TRACKING'
  }, strict_filters: true)
  raise 'Missing footer' unless html.include?('UNSUBSCRIBE') && html.include?('TRACKING')
  raise 'Unrelated order' if html.include?('#UNRELATED')
  html
end
play = 'href="https://shopify.com/123/account/orders/702"'
[[other, order], [], nil].each do |orders|
  html = render.call(['ordinary-tag', tag], orders)
  raise 'Missing direct link or count' unless html.include?(play) && html.include?('<b>2</b>')
  raise 'Wrong order label' unless html.include?('#EXAMPLE') == (orders == [other, order])
end
%w[en ru de es fr he].each do |locale|
  fields = {'locale' => {'value' => locale}, 'remaining' => {'value' => 1}}
  live = order.merge('metafields' => {'imen_wheel' => fields})
  html = render.call([tag], [live, other])
  raise 'Fresh count or locale missing' unless html.include?(play) && html.include?('<b>1</b>') &&
    html.include?("lang=\"#{locale}\"") && html.include?('dir="rtl"') == (locale == 'he')
end
expired = order.merge('metafields' => {'imen_wheel' => {'deadline' => {'value' => now - 1}}})
spent = order.merge('metafields' => {'imen_wheel' => {'remaining' => {'value' => 0}}})
[
  [[], [order]], [[tag, tag.sub('702', '701')], [order, other]],
  [[tag], [order.merge('cancelled' => true)]], [[tag], [spent]], [[tag], [expired]],
  [[tag], [order], nil], [[tag + '-bad'], []], [[tag.sub('702', '702bad')], []],
  [[tag.sub('702', '702.5')], []], [["imenxmas26-702-1.5-#{now}"], []],
  [[tag + '.1'], []], [[tag, "imenxmas26-701-1-#{now - 200}"], []],
  [["imenxmas26-702-0-#{now}"], []], [["imenxmas26-702-153-#{now}"], []],
  [["imenxmas26-702-2-#{now - 120}"], []], [["imenxmas26-702-2-#{now + 60}"], []]
].each do |args|
  html = render.call(*args)
  raise 'Unsafe direct link' if html.include?('https://shopify.com/') || html.include?('#EXAMPLE')
  raise 'Missing safe fallback' unless html.include?('https://example.test/account/orders')
end
puts 'Liquid OK: exact order, missing metafields, six languages, stale and ambiguous tags'
