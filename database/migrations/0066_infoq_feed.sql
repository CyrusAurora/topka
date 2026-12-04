-- InfoQ China moved its feed: /feed answers 404 or 451, /feed.xml serves the RSS.
UPDATE sources
SET config = jsonb_set(config, '{feedUrl}', '"https://www.infoq.cn/feed.xml"')
WHERE kind = 'rss' AND config->>'feedUrl' = 'https://www.infoq.cn/feed';
