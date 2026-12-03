export function resultImageUrls(result) {
  const explicitResults = collectUrls(Array.isArray(result?.results) ? result.results : []);
  if (explicitResults.length) return explicitResults;

  const dataResults = collectUrls(Array.isArray(result?.data) ? result.data : []);
  if (dataResults.length) return dataResults;

  return collectUrls([{ url: result?.url }]);
}

function collectUrls(items) {
  const urls = [];
  const add = (url) => {
    if (typeof url === "string" && url && !urls.includes(url)) urls.push(url);
  };
  items.forEach((item) => add(item?.url));
  return urls;
}
