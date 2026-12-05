FROM node:24
WORKDIR /usr/app
COPY . /usr/app/
RUN curl -fsSL grft.dev/get/gg | sh && dpkg -i gg.deb && rm gg.deb
EXPOSE 80
CMD ["gg", "./package.json"]
